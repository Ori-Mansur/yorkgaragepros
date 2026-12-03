<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Accountant export</h2>
          <span class="sub-brand">Excel workbook, CSV files, receipts and the annual HST summary</span>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">From</span><input type="date" v-model="from" /></label>
          <label class="input-wrapper"><span class="field-hint">To</span><input type="date" v-model="to" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Businesses</span>
            <select v-model="bizId">
              <option value="">All businesses combined</option>
              <option v-for="b in list" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </label>
        </div>
        <div class="adm-row" style="margin-top: 10px">
          <button class="adm-btn small" @click="setYear(lastYear)">Last year ({{ lastYear }})</button>
          <button class="adm-btn small" @click="setYear(lastYear + 1)">This year ({{ lastYear + 1 }})</button>
        </div>
      </section>

      <p v-if="loading" class="muted">Loading all records…</p>
      <template v-else-if="out">
        <!-- checks before export -->
        <section class="section-group">
          <label class="section-label">Checks before you export</label>
          <p v-if="!out.checks.length" class="adm-msg good">No problems found for this range.</p>
          <details v-for="c in out.checks" :key="c.title" class="adm-msg" :class="{ bad: c.level === 'warn' }" style="margin-bottom: 8px">
            <summary style="cursor: pointer; min-height: 32px">
              <strong>{{ c.count }}</strong> · {{ c.title }}
            </summary>
            <p v-if="c.help" style="margin: 8px 0 4px; font-size: 13px">{{ c.help }}</p>
            <ul style="margin: 6px 0 0; padding-left: 18px; font-size: 13px">
              <li v-for="(it, i) in c.items.slice(0, 50)" :key="i">{{ it }}</li>
              <li v-if="c.items.length > 50">… and {{ c.items.length - 50 }} more (all listed in the export)</li>
            </ul>
          </details>
        </section>

        <!-- annual HST summary -->
        <section class="section-group">
          <label class="section-label">HST summary · {{ from }} to {{ to }}</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Item</th>
                  <th v-for="s in out.scopes" :key="s.id || 'all'" class="num">{{ s.name }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in hstRows" :key="r.line">
                  <td><strong>{{ r.line }}</strong></td>
                  <td data-label="Item">{{ r.item }}</td>
                  <td v-for="s in out.scopes" :key="s.id || 'all'" class="num" :data-label="s.name">{{ money(out.hst[s.id || "__all"][r.key]) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="muted" style="font-size: 12px">
            Guide only. Line numbers of the GST/HST return; figures by invoice and expense date (not payment date). ITCs count only the business
            portion of each expense. Your businesses share one HST account, so the combined figure is the one for a single return. Your accountant
            files it.
          </p>
        </section>

        <!-- downloads -->
        <section class="section-group">
          <label class="section-label">Download</label>
          <div class="adm-row">
            <button class="adm-btn primary" :disabled="busy" @click="downloadXlsx">Excel workbook (.xlsx)</button>
            <button class="adm-btn" :disabled="busy" @click="downloadCsvZip">All tabs as CSV (.zip)</button>
            <button class="adm-btn" :disabled="busy || !receiptCount" @click="downloadReceipts">
              Receipts (.zip, {{ receiptCount }} file{{ receiptCount === 1 ? "" : "s" }})
            </button>
          </div>
          <p v-if="progress" class="muted" style="font-size: 13px">{{ progress }}</p>
          <p class="muted" style="font-size: 12px">Receipt files are named date_vendor_amount, matching the "Receipt file" column on the Expenses tab.</p>
        </section>

        <section class="section-group">
          <label class="section-label">Tabs in the workbook</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead><tr><th>Tab</th><th class="num">Rows</th><th>What it shows</th><th></th></tr></thead>
              <tbody>
                <tr v-for="t in out.tabs" :key="t.name">
                  <td data-label="Tab"><strong>{{ t.name }}</strong></td>
                  <td data-label="Rows" class="num">{{ t.rows.filter((r) => !r.__bold).length }}</td>
                  <td data-label="What it shows" class="muted" style="font-size: 12px">{{ t.note }}</td>
                  <td><button class="adm-btn small" @click="downloadCsv(t)">CSV</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref, shallowRef } from "vue";
import { sortedBusinesses } from "../../../js/admin/businesses.js";
import { buildExport } from "../../../js/admin/exportBuild.js";
import { fetchReceipts, loadExportData } from "../../../js/admin/exportData.js";
import { buildCsv, buildXlsx, buildZip, download } from "../../../js/admin/xlsx.js";
import { money } from "../../../js/admin/money.js";

const { businesses } = inject("admin");
const list = computed(() => sortedBusinesses(businesses.value));
const lastYear = new Date().getFullYear() - 1;
const from = ref(`${lastYear}-01-01`);
const to = ref(`${lastYear}-12-31`);
const bizId = ref("");
const data = shallowRef(null);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const progress = ref("");

const HST_ROWS = [
  ["line101", "101", "Sales and other revenue"],
  ["line103", "103", "HST collected"],
  ["line106", "106", "Input tax credits (ITCs)"],
  ["line109", "109", "Net tax (103 - 106); negative = refund"],
];
const hstRows = HST_ROWS.map(([key, line, item]) => ({ key, line, item }));

const out = computed(() => {
  if (!data.value || !from.value || !to.value || from.value > to.value) return null;
  return buildExport(data.value, { from: from.value, to: to.value, bizId: bizId.value });
});
const receiptCount = computed(() => (out.value ? Object.keys(out.value.receiptNames).length : 0));
const scopeName = computed(() => (bizId.value ? (businesses.value[bizId.value]?.slug || bizId.value) : "all-businesses"));
const base = computed(() => `export_${scopeName.value}_${from.value}_${to.value}`);
const fileSafe = (s) => s.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-|-$/g, "");

function setYear(y) {
  from.value = `${y}-01-01`;
  to.value = `${y}-12-31`;
}

onMounted(async () => {
  try {
    data.value = await loadExportData(businesses.value);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

function downloadXlsx() {
  download(buildXlsx(out.value.tabs), `${base.value}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  notice.value = `${base.value}.xlsx downloaded (${out.value.tabs.length} tabs).`;
}
function downloadCsv(t) {
  download(new TextEncoder().encode(buildCsv(t)), `${base.value}_${fileSafe(t.name)}.csv`, "text/csv;charset=utf-8");
}
function downloadCsvZip() {
  const files = Object.fromEntries(out.value.tabs.map((t) => [`${fileSafe(t.name)}.csv`, buildCsv(t)]));
  download(buildZip(files), `${base.value}_csv.zip`, "application/zip");
  notice.value = `${base.value}_csv.zip downloaded.`;
}
async function downloadReceipts() {
  busy.value = true;
  error.value = "";
  try {
    const expenses = data.value.expenses;
    const { files, failed } = await fetchReceipts(expenses, out.value.receiptNames, (d, n) => (progress.value = `Downloading receipts ${d} of ${n}…`));
    progress.value = "Zipping…";
    if (failed.length) files["_missing_receipts.txt"] = `These receipt files could not be downloaded:\n${failed.join("\n")}\n`;
    download(buildZip(files), `${base.value}_receipts.zip`, "application/zip");
    notice.value = `Receipts ZIP downloaded (${Object.keys(files).length - (failed.length ? 1 : 0)} files${failed.length ? `, ${failed.length} failed: see _missing_receipts.txt` : ""}).`;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
    progress.value = "";
  }
}
</script>

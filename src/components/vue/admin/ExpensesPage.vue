<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Expenses</h2>
          <span class="sub-brand">{{ business.name }}: job costs and overhead</span>
        </div>
        <div class="adm-row">
          <!-- On a phone this opens the camera straight away to snap the receipt -->
          <label class="adm-btn primary">
            📷 Add expense
            <input type="file" accept="image/*,application/pdf" capture="environment" style="display: none" @change="snap" />
          </label>
          <button class="adm-btn" @click="openForm(null)">+ Without receipt</button>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">From</span><input type="date" v-model="from" /></label>
          <label class="input-wrapper"><span class="field-hint">To</span><input type="date" v-model="to" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Job</span>
            <select v-model="jobFilter">
              <option value="">All</option>
              <option value="__overhead">Overhead (no job)</option>
              <option v-for="j in jobs" :key="j.id" :value="j.id">{{ j.label }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Category</span>
            <select v-model="catFilter">
              <option value="">All categories</option>
              <option v-for="c in categories" :key="c.name" :value="c.name">{{ c.name }}</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Search</span><input v-model="q" placeholder="Vendor or note" /></label>
          <label class="adm-row" style="font-size: 14px; gap: 8px"><input type="checkbox" v-model="showVoid" /> Show void</label>
        </div>
      </section>

      <section class="section-group" v-if="drafts.length">
        <label class="section-label">Recurring drafts waiting for you ({{ drafts.length }}): not counted until confirmed</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Date</th><th>Vendor</th><th>Category</th><th class="num">Total</th><th>Receipt</th><th></th></tr></thead>
            <tbody>
              <tr v-for="e in drafts" :key="e.id">
                <td data-label="Date" style="white-space: nowrap">{{ e.date }}</td>
                <td data-label="Vendor"><strong>{{ e.vendor }}</strong> <span class="badge partially_paid">Needs receipt</span></td>
                <td data-label="Category">{{ e.category || "—" }}</td>
                <td data-label="Total" class="num">{{ money(e.total) }}</td>
                <td data-label="Receipt">
                  <button v-if="e.receiptPath" class="adm-btn small" @click="openReceipt(e.receiptPath)">View</button>
                  <span v-else class="muted">—</span>
                </td>
                <td>
                  <div class="adm-row">
                    <button class="adm-btn small" @click="openForm(e)">Open</button>
                    <button class="adm-btn small primary" :disabled="busy" @click="confirmIt(e)">Confirm</button>
                    <button class="adm-btn small danger" @click="voidIt(e)">Void</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="section-group">
        <div class="summary-card">
          <div class="summary-row"><span>Expenses shown (business part)</span><span>{{ totals.count }}</span></div>
          <div class="summary-row"><span>Subtotal (before HST)</span><span>{{ money(totals.subtotal) }}</span></div>
          <div class="summary-row"><span>HST paid (input tax credits)</span><span>{{ money(totals.hst) }}</span></div>
          <div class="summary-row total-row"><span>Total</span><span class="total-amount">{{ money(totals.total) }}</span></div>
        </div>
      </section>

      <section class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr><th>Date</th><th>Vendor</th><th>Category</th><th>Job</th><th class="num">Subtotal</th><th class="num">HST</th><th class="num">Total</th><th>Receipt</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-if="loading"><td colspan="9" class="muted">Loading…</td></tr>
              <tr v-else-if="!shown.length"><td colspan="9" class="muted">No expenses{{ list.length ? " match" : " yet" }}.</td></tr>
              <tr v-for="e in shown" :key="e.id" :style="e.voided ? 'opacity:.5' : ''">
                <td data-label="Date" style="white-space: nowrap">{{ e.date }}</td>
                <td data-label="Vendor">
                  <strong>{{ e.vendor }}</strong>
                  <span v-if="e.businessPct < 100" class="badge partially_paid" style="margin-left: 6px">{{ e.businessPct }}% business</span>
                  <span v-if="e.voided" class="badge void" style="margin-left: 6px">void</span>
                  <span v-if="!e.voided && e.hst > 0 && !e.vendorHstNumber" class="badge legacy" style="margin-left: 6px" title="HST paid but no supplier GST/HST number">no HST #</span>
                </td>
                <td data-label="Category">{{ e.category || "—" }}<div v-if="e.subcontractorName" class="muted" style="font-size: 11px">{{ e.subcontractorName }}</div></td>
                <td data-label="Job">
                  <a v-if="e.jobId" :href="link(`documents/${e.jobId}/`)" style="color: #fcd34d">{{ e.jobNumber || "job" }}</a>
                  <span v-else class="muted">Overhead</span>
                </td>
                <td data-label="Subtotal" class="num">{{ money(e.subtotal) }}</td>
                <td data-label="HST" class="num">{{ money(e.hst) }}</td>
                <td data-label="Total" class="num">{{ money(e.total) }}</td>
                <td data-label="Receipt">
                  <button v-if="e.receiptPath" class="adm-btn small" @click="openReceipt(e.receiptPath)">View</button>
                  <span v-else class="muted">—</span>
                </td>
                <td>
                  <div class="adm-row" v-if="!e.voided">
                    <button class="adm-btn small" @click="openForm(e)">Edit</button>
                    <button class="adm-btn small danger" @click="voidIt(e)">Void</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <!-- add / edit -->
    <div v-if="form" class="adm-dialog" @click.self="close">
      <div class="adm-stack">
        <h3>{{ form.draft ? "Recurring draft" : form.id ? "Edit expense" : "New expense" }} · {{ business.name }}</h3>
        <p v-if="form.draft" class="adm-msg" style="font-size: 12px">Draft from a recurring expense: it does not count until confirmed. Add the receipt and check the amounts first.</p>
        <img v-if="preview" :src="preview" alt="Receipt" style="width: 100%; max-height: 220px; object-fit: contain; border-radius: 8px; background: #0f172a" />
        <label class="adm-btn" style="text-align: center">
          {{ file || form.receiptPath ? "Replace receipt" : "📷 Add receipt photo / PDF" }}
          <input type="file" accept="image/*,application/pdf" capture="environment" style="display: none" @change="pickFile" />
        </label>
        <p v-if="file" class="muted" style="font-size: 12px">{{ file.name }}</p>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Date</span><input type="date" v-model="form.date" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Vendor <a :href="link('vendors/')" style="color: #f59e0b">list</a></span>
            <input v-model="form.vendor" list="adm-vendor-list" placeholder="Type to search, e.g. Home Depot" autocomplete="off" @change="pickVendor" />
            <datalist id="adm-vendor-list"><option v-for="v in activeVendors" :key="v.id" :value="v.name" /></datalist>
          </label>
          <label class="input-wrapper"><span class="field-hint">Subtotal (before HST)</span><input type="number" inputmode="decimal" step="0.01" v-model.number="form.subtotal" @input="autoTotal" /></label>
          <label class="input-wrapper">
            <span class="field-hint">HST paid <a href="#" style="color: #f59e0b" @click.prevent="hst13">13%</a></span>
            <input type="number" inputmode="decimal" step="0.01" v-model.number="form.hst" @input="autoTotal" />
          </label>
          <label class="input-wrapper"><span class="field-hint">Total</span><input type="number" inputmode="decimal" step="0.01" v-model.number="form.total" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Category</span>
            <select v-model="form.category">
              <option value="">Choose…</option>
              <option v-for="c in categories" :key="c.name" :value="c.name">{{ c.name }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Paid with</span>
            <select v-model="form.paymentMethod">
              <option value="">—</option>
              <option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Job (empty = overhead)</span>
            <select v-model="form.jobId">
              <option value="">Overhead (no job)</option>
              <option v-for="j in jobs" :key="j.id" :value="j.id">{{ j.label }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Subcontractor (optional)</span>
            <select v-model="form.subcontractorId" @change="pickSub">
              <option value="">—</option>
              <option v-for="s in subs" :key="s.id" :value="s.id">{{ s.name }}</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Business use %</span><input type="number" inputmode="numeric" min="0" max="100" v-model.number="form.businessPct" /></label>
          <label class="input-wrapper"><span class="field-hint">Supplier GST/HST # (from receipt)</span><input v-model="form.vendorHstNumber" placeholder="As printed: 781004817 or 123456789 RT0001" autocomplete="off" /><span v-if="hstNumberIs9Only(form.vendorHstNumber)" class="muted" style="font-size: 11px">9-digit only</span></label>
        </div>
        <p v-if="form.vendor && !form.vendorId" class="adm-row muted" style="font-size: 12px; gap: 8px">
          <span>“{{ form.vendor.trim() }}” is not in the vendor list.</span>
          <button class="adm-btn small" :disabled="busy" @click="addAsVendor">Add “{{ form.vendor.trim() }}” as vendor</button>
        </p>
        <p v-else-if="form.vendorId" class="muted" style="font-size: 12px">Vendor: {{ vendorName(form.vendorId) }}{{ form.vendorHstNumber ? "" : " (no GST/HST number on file)" }}</p>
        <p v-if="Number(form.hst) > 0 && !form.vendorHstNumber" class="adm-msg" style="font-size: 12px">HST paid but no supplier GST/HST number: add it from the receipt so the input tax credit can be claimed.</p>
        <p v-if="form.businessPct < 100" class="muted" style="font-size: 12px">
          Mixed receipt: only {{ form.businessPct }}% counts ({{ money((Number(form.subtotal) || 0) * form.businessPct / 100) }} + HST
          {{ money((Number(form.hst) || 0) * form.businessPct / 100) }}).
        </p>
        <label class="input-wrapper"><span class="field-hint">Note</span><input v-model="form.note" /></label>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" :disabled="busy" @click="save(false)">{{ busy ? "Saving…" : form.draft ? "Save draft" : "Save expense" }}</button>
          <button v-if="form.draft" class="adm-btn primary" :disabled="busy" @click="save(true)">Save and confirm</button>
          <button class="adm-btn" @click="close">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref } from "vue";
import { listDocuments } from "../../../js/admin/docService.js";
import { confirmDraftExpense, loadExpenses, loadSubcontractors, openReceipt, saveExpense, voidExpense } from "../../../js/admin/expenses.js";
import { businessPart, categoriesOf, expenseTotals, hstNumberIs9Only } from "../../../js/admin/bookkeeping.js";
import { findVendorByName, loadVendors, saveVendor } from "../../../js/admin/vendors.js";
import { PAYMENT_METHODS, money, round2, todayISO } from "../../../js/admin/money.js";

const { business, link } = inject("admin");
const params = new URLSearchParams(window.location.search);
const list = ref([]);
const jobs = ref([]);
const subs = ref([]);
const vendors = ref([]);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");
const year = new Date().getFullYear();
const from = ref(`${year}-01-01`);
const to = ref(`${year}-12-31`);
const jobFilter = ref(params.get("job") || "");
const catFilter = ref("");
const q = ref("");
const showVoid = ref(false);
const form = ref(null);
const file = ref(null);
const preview = ref("");

const categories = computed(() => categoriesOf(business.value));
const shown = computed(() => {
  const s = q.value.trim().toLowerCase();
  return list.value.filter(
    (e) =>
      (showVoid.value || !e.voided) &&
      !(e.draft && !e.voided) &&
      e.date >= from.value &&
      e.date <= to.value &&
      (!jobFilter.value || (jobFilter.value === "__overhead" ? !e.jobId : e.jobId === jobFilter.value)) &&
      (!catFilter.value || e.category === catFilter.value) &&
      (!s || `${e.vendor} ${e.note}`.toLowerCase().includes(s))
  );
});
const totals = computed(() => expenseTotals(shown.value));
// Recurring drafts (any date) until confirmed or voided.
const drafts = computed(() => list.value.filter((e) => e.draft && !e.voided).sort((a, b) => String(a.date).localeCompare(String(b.date))));
const activeVendors = computed(() => vendors.value.filter((v) => v.active !== false && !v.mergedInto));
const vendorName = (id) => vendors.value.find((v) => v.id === id)?.name || "";

async function load() {
  try {
    const [l, docs, s, v] = await Promise.all([
      loadExpenses(business.value.id),
      listDocuments(business.value),
      loadSubcontractors(business.value.id),
      loadVendors(business.value.id).catch(() => []),
    ]);
    list.value = l;
    vendors.value = v;
    subs.value = s.filter((x) => x.active !== false);
    jobs.value = docs
      .filter((d) => ["INVOICE", "RECEIPT", "QUOTE"].includes(d.type) && d.status !== "void" && !d.legacy)
      .map((d) => ({ id: d.id, number: d.number, label: `${d.number} · ${d.billTo?.clientName || ""}`.trim() }));
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
  if (params.get("job") && params.get("add") === "1") openForm(null);
}
onMounted(load);

function openForm(e) {
  dlgError.value = "";
  file.value = null;
  preview.value = "";
  form.value = e
    ? { ...e, jobId: e.jobId || "", subcontractorId: e.subcontractorId || "", vendorId: e.vendorId || "", vendorHstNumber: e.vendorHstNumber || "" }
    : { date: todayISO(), vendor: "", vendorId: "", vendorHstNumber: "", subtotal: "", hst: "", total: "", category: "", paymentMethod: "", jobId: jobFilter.value && jobFilter.value !== "__overhead" ? jobFilter.value : "", subcontractorId: "", businessPct: 100, note: "" };
}
/** Typed or picked vendor name: link it and fill the vendor's defaults. */
function pickVendor() {
  const f = form.value;
  const v = findVendorByName(activeVendors.value, f.vendor);
  if (!v) {
    f.vendorId = "";
    return;
  }
  applyVendor(v);
}
function applyVendor(v) {
  const f = form.value;
  f.vendorId = v.id;
  f.vendor = v.name;
  if (v.hstNumber) f.vendorHstNumber = v.hstNumber;
  const cat = categories.value.find((c) => c.code && c.code === v.categoryCode) || categories.value.find((c) => c.name === v.category);
  if (cat) f.category = cat.name;
  if (v.paymentMethod) f.paymentMethod = v.paymentMethod;
  if (v.hstCharged === false) {
    f.hst = 0;
    autoTotal();
  }
}
async function addAsVendor() {
  const f = form.value;
  dlgError.value = "";
  busy.value = true;
  try {
    const cat = categories.value.find((c) => c.name === f.category);
    const id = await saveVendor(
      business.value.id,
      { name: f.vendor, categoryCode: cat?.code || "", category: f.category, paymentMethod: f.paymentMethod, hstNumber: f.vendorHstNumber, hstCharged: true },
      categories.value,
      vendors.value
    );
    vendors.value = await loadVendors(business.value.id);
    const v = vendors.value.find((x) => x.id === id);
    if (v) applyVendor(v);
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}
function setFile(f) {
  file.value = f || null;
  preview.value = f && f.type.startsWith("image/") ? URL.createObjectURL(f) : "";
}
function snap(ev) {
  const f = ev.target.files?.[0];
  ev.target.value = "";
  if (!f) return;
  openForm(null);
  setFile(f);
}
function pickFile(ev) {
  setFile(ev.target.files?.[0]);
  ev.target.value = "";
}
function close() {
  form.value = null;
  setFile(null);
}
function autoTotal() {
  const s = Number(form.value.subtotal) || 0;
  const h = Number(form.value.hst) || 0;
  if (s || h) form.value.total = round2(s + h);
}
function hst13() {
  form.value.hst = round2((Number(form.value.subtotal) || 0) * 0.13);
  autoTotal();
}
function pickSub() {
  const s = subs.value.find((x) => x.id === form.value.subcontractorId);
  if (s && !form.value.category) form.value.category = categories.value.find((c) => /subcontract/i.test(c.name))?.name || "";
  if (s && !form.value.vendor) form.value.vendor = s.name;
}

async function save(confirm = false) {
  dlgError.value = "";
  busy.value = true;
  try {
    const f = form.value;
    if (!f.vendorId) pickVendor();
    const job = jobs.value.find((j) => j.id === f.jobId);
    const sub = subs.value.find((s) => s.id === f.subcontractorId);
    const cat = categories.value.find((c) => c.name === f.category);
    const id = await saveExpense(
      business.value.id,
      { ...f, jobId: f.jobId || null, jobNumber: job?.number || "", subcontractorId: f.subcontractorId || null, subcontractorName: sub?.name || "", categoryCode: cat?.code || "" },
      file.value
    );
    if (confirm && f.draft) await confirmDraftExpense(id);
    notice.value = f.draft && !confirm ? `Draft from ${f.vendor} saved (not counted until confirmed).` : `Expense from ${f.vendor} saved (${money(businessPart(f).total)} business part).`;
    close();
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function confirmIt(e) {
  const warn = e.receiptPath ? "" : " There is no receipt attached yet.";
  if (!confirm(`Confirm the ${e.vendor} expense of ${money(e.total)} for ${e.date}? It will then count.${warn}`)) return;
  busy.value = true;
  try {
    await confirmDraftExpense(e.id);
    notice.value = `${e.vendor} ${e.date} confirmed.`;
    await load();
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = false;
  }
}

async function voidIt(e) {
  const reason = prompt(`Void the ${e.vendor} expense of ${money(e.total)}? Reason:`);
  if (!reason) return;
  try {
    await voidExpense(e.id, reason);
    notice.value = "Expense voided (kept on record).";
    await load();
  } catch (err) {
    error.value = err.message;
  }
}
</script>

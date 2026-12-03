<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Partners</h2>
          <span class="sub-brand">{{ business.name }}: profit shares per job and payouts</span>
        </div>
        <button class="adm-btn primary" :disabled="!partnerNames.length" @click="openPayout">+ Payout</button>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>
      <p v-if="!partnerNames.length && !loading" class="adm-msg">
        No partners yet. Add them (name and default %) in Settings &gt; Businesses &gt; {{ business.name }}, then set the split on each job's page.
      </p>

      <section class="section-group">
        <label class="section-label">Totals</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Partner</th><th class="num">Jobs</th><th class="num">Share earned</th><th class="num">Paid</th><th class="num">Still owed</th></tr></thead>
            <tbody>
              <tr v-if="loading"><td colspan="5" class="muted">Loading…</td></tr>
              <tr v-else-if="!totalsList.length"><td colspan="5" class="muted">No shares or payouts yet.</td></tr>
              <tr v-for="t in totalsList" :key="t.name">
                <td data-label="Partner"><strong>{{ t.name }}</strong></td>
                <td data-label="Jobs" class="num">{{ t.jobs }}</td>
                <td data-label="Share earned" class="num">{{ money(t.owed) }}</td>
                <td data-label="Paid" class="num">{{ money(t.paid) }}</td>
                <td data-label="Still owed" class="num"><strong>{{ money(t.balance) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="muted" style="font-size: 12px">
          Share = partner % of the job's profit before the split (revenue before HST minus supplier costs or estimate, job costs, lead cost and
          subcontractors). Your accountant decides how payouts are reported.
        </p>
      </section>

      <section class="section-group">
        <label class="section-label">Shares by job</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Job</th><th>Date</th><th>Partner</th><th class="num">Profit before split</th><th class="num">%</th><th class="num">Share</th></tr></thead>
            <tbody>
              <tr v-if="!shares.length"><td colspan="6" class="muted">No jobs with a partner split yet.</td></tr>
              <tr v-for="s in shares" :key="s.jobId">
                <td data-label="Job"><a :href="link(`documents/${s.jobId}/`)" style="color: #fcd34d">{{ s.number }}</a></td>
                <td data-label="Date">{{ s.date }}</td>
                <td data-label="Partner">{{ s.partnerName }}</td>
                <td data-label="Profit before split" class="num">{{ money(s.beforePartner) }}</td>
                <td data-label="%" class="num">{{ s.pct }}%</td>
                <td data-label="Share" class="num">{{ money(s.amount) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="section-group">
        <label class="section-label">Payouts</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Date</th><th>Partner</th><th class="num">Amount</th><th>Job</th><th>Method</th><th>Note</th><th></th></tr></thead>
            <tbody>
              <tr v-if="!payouts.length"><td colspan="7" class="muted">No payouts yet.</td></tr>
              <tr v-for="p in payouts" :key="p.id" :style="p.voided ? 'opacity:.5' : ''">
                <td data-label="Date">{{ p.date }}</td>
                <td data-label="Partner">{{ p.partnerName }} <span v-if="p.voided" class="badge void">void</span></td>
                <td data-label="Amount" class="num">{{ money(p.amount) }}</td>
                <td data-label="Job"><a v-if="p.jobId" :href="link(`documents/${p.jobId}/`)" style="color: #fcd34d">{{ p.jobNumber }}</a><span v-else class="muted">—</span></td>
                <td data-label="Method">{{ p.method || "—" }}</td>
                <td data-label="Note">{{ p.voided ? p.voidReason : p.note }}</td>
                <td><button v-if="!p.voided" class="adm-btn small danger" @click="voidIt(p)">Void</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <div v-if="form" class="adm-dialog" @click.self="form = null">
      <div class="adm-stack">
        <h3>Record a payout · {{ business.name }}</h3>
        <label class="input-wrapper">
          <span class="field-hint">Partner</span>
          <select v-model="form.partnerName"><option v-for="n in partnerNames" :key="n" :value="n">{{ n }}</option></select>
        </label>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Date</span><input type="date" v-model="form.date" /></label>
          <label class="input-wrapper"><span class="field-hint">Amount</span><input type="number" inputmode="decimal" step="0.01" v-model.number="form.amount" /></label>
          <label class="input-wrapper">
            <span class="field-hint">For job (optional)</span>
            <select v-model="form.jobId">
              <option value="">—</option>
              <option v-for="s in shares.filter((x) => x.partnerName === form.partnerName)" :key="s.jobId" :value="s.jobId">{{ s.number }} ({{ money(s.amount) }})</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Method</span>
            <select v-model="form.method"><option value="">—</option><option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option></select>
          </label>
        </div>
        <label class="input-wrapper"><span class="field-hint">Note</span><input v-model="form.note" /></label>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" :disabled="busy" @click="save">Save payout</button>
          <button class="adm-btn" @click="form = null">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref } from "vue";
import { loadPayouts, savePayout, voidPayout } from "../../../js/admin/expenses.js";
import { loadJobProfits } from "../../../js/admin/jobs.js";
import { partnerTotals } from "../../../js/admin/bookkeeping.js";
import { PAYMENT_METHODS, money, todayISO } from "../../../js/admin/money.js";

const { business, link } = inject("admin");
const jobs = ref([]);
const payouts = ref([]);
const form = ref(null);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");

const partnerNames = computed(() => (business.value.partners || []).map((p) => p.name).filter(Boolean));
const shares = computed(() =>
  jobs.value
    .filter((j) => j.profit.partnerName)
    .map((j) => ({ jobId: j.doc.id, number: j.doc.number, date: j.doc.issueDate, partnerName: j.profit.partnerName, pct: j.profit.partnerPct, beforePartner: j.profit.beforePartner, amount: j.profit.partnerShare }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
);
const totalsList = computed(() => Object.values(partnerTotals(shares.value, payouts.value)));

async function load() {
  try {
    [jobs.value, payouts.value] = await Promise.all([loadJobProfits(business.value), loadPayouts(business.value.id)]);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

function openPayout() {
  dlgError.value = "";
  form.value = { partnerName: partnerNames.value[0] || "", date: todayISO(), amount: "", jobId: "", method: "E-Transfer", note: "" };
}
async function save() {
  busy.value = true;
  try {
    const s = shares.value.find((x) => x.jobId === form.value.jobId);
    await savePayout(business.value.id, { ...form.value, jobNumber: s?.number || "" });
    notice.value = "Payout recorded.";
    form.value = null;
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function voidIt(p) {
  const reason = prompt(`Void the ${money(p.amount)} payout to ${p.partnerName}? Reason:`);
  if (!reason) return;
  try {
    await voidPayout(p.id, reason);
    await load();
  } catch (e) {
    error.value = e.message;
  }
}
</script>

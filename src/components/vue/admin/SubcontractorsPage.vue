<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Subcontractors</h2>
          <span class="sub-brand">{{ business.name }}: payments per job and yearly totals</span>
        </div>
        <button class="adm-btn primary" @click="openForm(null)">+ Subcontractor</button>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Year</span>
            <select v-model.number="year"><option v-for="y in years" :key="y" :value="y">{{ y }}</option></select>
          </label>
        </div>
        <p class="muted" style="font-size: 12px">
          Payments are expenses with a subcontractor picked (Expenses screen). Anyone paid {{ money(T5018_THRESHOLD) }} or more in a calendar year is
          flagged for possible T5018 slips; your accountant confirms.
        </p>
        <p v-if="flagged.length" class="adm-msg">T5018 review for {{ year }}: {{ flagged.map((t) => `${t.name} (${money(t.total)})`).join(", ") }}.</p>
      </section>

      <section class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Name</th><th>Business number</th><th>Contact</th><th class="num">Paid in year</th><th class="num">Payments</th><th>T5018</th><th></th></tr></thead>
            <tbody>
              <tr v-if="loading"><td colspan="7" class="muted">Loading…</td></tr>
              <tr v-else-if="!subs.length"><td colspan="7" class="muted">No subcontractors yet.</td></tr>
              <tr v-for="s in subs" :key="s.id" :style="s.active === false ? 'opacity:.55' : ''">
                <td data-label="Name"><strong>{{ s.name }}</strong></td>
                <td data-label="Business number">{{ s.businessNumber || "—" }}</td>
                <td data-label="Contact">{{ s.phone }} <div class="muted" style="font-size: 11px">{{ s.email }}</div></td>
                <td data-label="Paid in year" class="num">{{ money(totals[s.id]?.total || 0) }}</td>
                <td data-label="Payments" class="num">{{ totals[s.id]?.payments || 0 }}</td>
                <td data-label="T5018"><span v-if="totals[s.id]?.t5018" class="badge partially_paid">Review</span><span v-else class="muted">—</span></td>
                <td>
                  <div class="adm-row">
                    <a class="adm-btn small" :href="link(`expenses/?sub=${s.id}`)" @click.prevent="filter = s.id">Payments</a>
                    <button class="adm-btn small" @click="openForm(s)">Edit</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="section-group" v-if="filter">
        <label class="section-label">Payments to {{ subs.find((s) => s.id === filter)?.name }} in {{ year }}</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Date</th><th>Job</th><th class="num">Amount</th><th class="num">HST</th><th>Note</th></tr></thead>
            <tbody>
              <tr v-if="!payments.length"><td colspan="5" class="muted">No payments.</td></tr>
              <tr v-for="p in payments" :key="p.id">
                <td data-label="Date">{{ p.date }}</td>
                <td data-label="Job"><a v-if="p.jobId" :href="link(`documents/${p.jobId}/`)" style="color: #fcd34d">{{ p.jobNumber }}</a><span v-else class="muted">—</span></td>
                <td data-label="Amount" class="num">{{ money(businessPart(p).subtotal) }}</td>
                <td data-label="HST" class="num">{{ money(businessPart(p).hst) }}</td>
                <td data-label="Note">{{ p.note }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <div v-if="form" class="adm-dialog" @click.self="form = null">
      <div class="adm-stack">
        <h3>{{ form.id ? "Edit subcontractor" : "New subcontractor" }}</h3>
        <label class="input-wrapper"><span class="field-hint">Name</span><input v-model="form.name" /></label>
        <label class="input-wrapper"><span class="field-hint">Business number / HST number</span><input v-model="form.businessNumber" /></label>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Phone</span><input v-model="form.phone" inputmode="tel" /></label>
          <label class="input-wrapper"><span class="field-hint">Email</span><input v-model="form.email" inputmode="email" /></label>
        </div>
        <label class="input-wrapper"><span class="field-hint">Address (needed for T5018)</span><AddressInput v-model="form.address" need-postal /></label>
        <label class="adm-row" style="font-size: 14px; gap: 8px"><input type="checkbox" v-model="form.active" /> Active</label>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" :disabled="busy" @click="save">Save</button>
          <button class="adm-btn" @click="form = null">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import AddressInput from "./AddressInput.vue";
import { computed, inject, onMounted, ref } from "vue";
import { loadExpenses, loadSubcontractors, saveSubcontractor } from "../../../js/admin/expenses.js";
import { T5018_THRESHOLD, businessPart, countsExpense, subcontractorYearTotals } from "../../../js/admin/bookkeeping.js";
import { money } from "../../../js/admin/money.js";

const { business, link } = inject("admin");
const now = new Date().getFullYear();
const years = [now, now - 1, now - 2];
const year = ref(now);
const subs = ref([]);
const expenses = ref([]);
const filter = ref("");
const form = ref(null);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");

const totals = computed(() => subcontractorYearTotals(expenses.value, year.value));
const flagged = computed(() => Object.values(totals.value).filter((t) => t.t5018).map((t) => ({ ...t, name: subs.value.find((s) => s.id === t.subcontractorId)?.name || t.name })));
const payments = computed(() => expenses.value.filter((e) => countsExpense(e) && e.subcontractorId === filter.value && String(e.date).startsWith(String(year.value))));

async function load() {
  try {
    [subs.value, expenses.value] = await Promise.all([loadSubcontractors(business.value.id), loadExpenses(business.value.id)]);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

function openForm(s) {
  dlgError.value = "";
  form.value = s ? { ...s } : { name: "", businessNumber: "", phone: "", email: "", address: "", active: true };
}
async function save() {
  busy.value = true;
  try {
    await saveSubcontractor(business.value.id, form.value);
    notice.value = `${form.value.name} saved.`;
    form.value = null;
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

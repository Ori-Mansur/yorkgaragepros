<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Recurring expenses</h2>
          <span class="sub-brand">{{ business.name }}: phone, subscriptions, insurance…</span>
        </div>
        <div class="adm-row">
          <button class="adm-btn primary" @click="openForm(null)">+ Recurring expense</button>
          <button class="adm-btn" :disabled="busy || !list.length" @click="createNow">Create due drafts now</button>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group">
        <p class="muted" style="font-size: 13px; margin: 0">
          Each month (or year) a draft expense marked “Needs receipt” is created automatically every morning. Drafts never count in totals, the HST
          summary or the export until you confirm them on the
          <a :href="link('expenses/')" style="color: #fcd34d">Expenses</a> page.
          <span v-if="pendingDrafts">{{ pendingDrafts }} draft{{ pendingDrafts === 1 ? "" : "s" }} waiting now.</span>
        </p>
      </section>

      <section class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr><th>Vendor</th><th>Category</th><th class="num">Amount</th><th class="num">HST</th><th>Every</th><th>From – to</th><th>Next draft</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-if="loading"><td colspan="8" class="muted">Loading…</td></tr>
              <tr v-else-if="!list.length"><td colspan="8" class="muted">No recurring expenses yet.</td></tr>
              <tr v-for="r in list" :key="r.id" :style="r.active === false ? 'opacity:.55' : ''">
                <td data-label="Vendor">
                  <strong>{{ r.vendorName }}</strong>
                  <span v-if="r.active === false" class="badge void" style="margin-left: 6px">stopped</span>
                  <span v-if="r.businessPct < 100" class="badge partially_paid" style="margin-left: 6px">{{ r.businessPct }}% business</span>
                  <div v-if="r.note" class="muted" style="font-size: 11px">{{ r.note }}</div>
                </td>
                <td data-label="Category">{{ r.category || "—" }}</td>
                <td data-label="Amount" class="num">{{ money(r.subtotal) }}</td>
                <td data-label="HST" class="num">{{ money(r.hst) }}</td>
                <td data-label="Every">{{ r.frequency === "yearly" ? "Year" : "Month" }}</td>
                <td data-label="From – to" style="white-space: nowrap">{{ r.startDate }} – {{ r.endDate || "no end" }}</td>
                <td data-label="Next draft" style="white-space: nowrap">{{ nextDraft(r) || "—" }}</td>
                <td><button class="adm-btn small" @click="openForm(r)">Edit</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <div v-if="form" class="adm-dialog" @click.self="form = null">
      <div class="adm-stack">
        <h3>{{ form.id ? "Edit recurring expense" : "New recurring expense" }} · {{ business.name }}</h3>
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Vendor <a :href="link('vendors/')" style="color: #f59e0b">add / edit vendors</a></span>
            <select v-model="form.vendorId" @change="pickVendor">
              <option value="">Choose…</option>
              <option v-for="v in activeVendors" :key="v.id" :value="v.id">{{ v.name }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Category</span>
            <select v-model="form.category">
              <option value="">Choose…</option>
              <option v-for="c in categories" :key="c.name" :value="c.name">{{ c.name }}</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Amount (before HST)</span><input type="number" inputmode="decimal" step="0.01" v-model.number="form.subtotal" /></label>
          <label class="input-wrapper">
            <span class="field-hint">HST <a href="#" style="color: #f59e0b" @click.prevent="form.hst = round2((Number(form.subtotal) || 0) * 0.13)">13%</a></span>
            <input type="number" inputmode="decimal" step="0.01" v-model.number="form.hst" />
          </label>
          <label class="input-wrapper"><span class="field-hint">Business use %</span><input type="number" inputmode="numeric" min="0" max="100" v-model.number="form.businessPct" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Paid with</span>
            <select v-model="form.paymentMethod">
              <option value="">—</option>
              <option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Every</span>
            <select v-model="form.frequency">
              <option value="monthly">Month</option>
              <option value="yearly">Year</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Start (first draft date)</span><input type="date" v-model="form.startDate" /></label>
          <label class="input-wrapper"><span class="field-hint">End (optional)</span><input type="date" v-model="form.endDate" /></label>
        </div>
        <label class="input-wrapper"><span class="field-hint">Note</span><input v-model="form.note" /></label>
        <p class="muted" style="font-size: 12px">
          Drafts are dated on the start date's day each {{ form.frequency === "yearly" ? "year" : "month" }}. A start date in the past creates the missed
          drafts too (each one still needs confirming).
        </p>
        <label class="adm-row" style="font-size: 14px; gap: 8px"><input type="checkbox" v-model="form.active" /> Active (uncheck to stop new drafts)</label>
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
import { computed, inject, onMounted, ref } from "vue";
import { loadExpenses } from "../../../js/admin/expenses.js";
import { categoriesOf } from "../../../js/admin/bookkeeping.js";
import { PAYMENT_METHODS, money, round2, todayISO } from "../../../js/admin/money.js";
import { createDueDrafts, loadRecurring, loadVendors, saveRecurring } from "../../../js/admin/vendors.js";
import { recurringDue } from "../../../js/admin/reminders.js";

const { business, link } = inject("admin");
const list = ref([]);
const vendors = ref([]);
const pendingDrafts = ref(0);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");
const form = ref(null);

const categories = computed(() => categoriesOf(business.value));
const activeVendors = computed(() => vendors.value.filter((v) => (v.active !== false && !v.mergedInto) || v.id === form.value?.vendorId));

/** Date of the next draft after today (or "" if stopped / ended). */
function nextDraft(r) {
  const today = todayISO();
  const later = `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
  return recurringDue(r, later).find((p) => p.date > today)?.date || "";
}

async function load() {
  try {
    const [r, v, e] = await Promise.all([loadRecurring(business.value.id), loadVendors(business.value.id), loadExpenses(business.value.id)]);
    list.value = r.filter((x) => !x.voided);
    vendors.value = v;
    pendingDrafts.value = e.filter((x) => x.draft && !x.voided).length;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

function openForm(r) {
  dlgError.value = "";
  form.value = r
    ? { ...r, active: r.active !== false }
    : { vendorId: "", category: "", subtotal: "", hst: "", businessPct: 100, paymentMethod: "", frequency: "monthly", startDate: todayISO(), endDate: "", note: "", active: true };
}
function pickVendor() {
  const v = vendors.value.find((x) => x.id === form.value.vendorId);
  if (!v) return;
  const cat = categories.value.find((c) => c.code && c.code === v.categoryCode);
  if (cat) form.value.category = cat.name;
  if (v.paymentMethod) form.value.paymentMethod = v.paymentMethod;
  if (v.hstCharged === false) form.value.hst = 0;
}
async function save() {
  dlgError.value = "";
  busy.value = true;
  try {
    await saveRecurring(business.value.id, form.value, vendors.value, categories.value);
    notice.value = "Recurring expense saved. Drafts are created every morning, or use “Create due drafts now”.";
    form.value = null;
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function createNow() {
  busy.value = true;
  try {
    const n = await createDueDrafts(list.value, todayISO());
    notice.value = n ? `${n} draft${n === 1 ? "" : "s"} created. Confirm them on the Expenses page.` : "Nothing new is due; drafts so far already exist.";
    await load();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

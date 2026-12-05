<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Documents</h2>
          <span class="sub-brand">Invoices, quotes, receipts and credit notes</span>
        </div>
        <div class="adm-row">
          <a class="adm-btn" :href="link('documents/new/?type=QUOTE')">+ Quote</a>
          <a class="adm-btn" :href="link('documents/new/?type=INVOICE')">+ Invoice</a>
          <a class="adm-btn primary" :href="link('documents/new/?type=RECEIPT')">+ Receipt</a>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Search
            </span><input v-model="filters.q" placeholder="Number, name, phone, email, address" />
          </label>
          <label class="input-wrapper"><span class="field-hint">Type
            </span><select v-model="filters.type">
              <option value="">All types</option>
              <option v-for="(label, key) in DOC_TYPES" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Status
            </span><select v-model="filters.status">
              <option value="">All except voided</option>
              <option value="all">All (including voided)</option>
              <option value="void">Voided</option>
              <option value="owing">Balance owing</option>
              <option value="overdue">Overdue (past due date)</option>
              <template v-for="(label, key) in STATUS_LABELS" :key="key"><option v-if="key !== 'void'" :value="key">{{ label }}</option></template>
            </select>
          </label>
        </div>
      </section>

      <section class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Shown</th>
                <th class="num">Total invoiced</th>
                <th class="num">Total paid</th>
                <th class="num">Balance owing</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-label="Shown">{{ filtered.length }}</td>
                <td data-label="Total invoiced" class="num"><strong>{{ summary.estimated ? "≈ " : "" }}{{ money(summary.invoiced) }}</strong></td>
                <td data-label="Total paid" class="num"><strong>{{ money(summary.paid) }}</strong></td>
                <td data-label="Balance owing" class="num"><strong>{{ money(summary.owing) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="muted" style="font-size: 12px; margin: 6px 0 0">Invoices and sales receipts in the list above, less credit notes. Quotes and voided documents are never counted.</p>
      </section>

      <section class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Number</th>
                <th>Type</th>
                <th>Customer</th>
                <th>Date</th>
                <th class="num">Total</th>
                <th class="num">Paid</th>
                <th class="num">Balance</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading"><td colspan="8" class="muted">Loading…</td></tr>
              <tr v-else-if="!filtered.length"><td colspan="8" class="muted">Nothing found.</td></tr>
              <tr v-for="d in filtered" :key="d.id" class="click" @click="open(d.id)">
                <td data-label="Number">
                  <strong>{{ d.number || "—" }}</strong>
                </td>
                <td data-label="Type">{{ typeLabel(d) }}</td>
                <td data-label="Customer">
                  {{ d.billTo?.clientName || "—" }}
                  <div class="muted" style="font-size: 11px">{{ d.billTo?.phone }}</div>
                </td>
                <td data-label="Date" style="white-space: nowrap">{{ d.issueDate }}</td>
                <td data-label="Total" class="num">{{ d.totalsEstimated ? "≈ " : "" }}{{ money(d.total) }}</td>
                <td data-label="Paid" class="num">{{ d.type === "CREDIT_NOTE" ? "" : money(d.amountPaid) }}</td>
                <td data-label="Balance" class="num">{{ d.type === "INVOICE" || d.type === "RECEIPT" ? money(d.balance) : "" }}</td>
                <td data-label="Status">
                  <span class="badge" :class="d.status">{{ STATUS_LABELS[d.status] || d.status }}</span>
                  <span v-if="d.legacy" class="badge legacy" title="Created before phase 2; read-only until data cleanup">old</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import { listDocuments } from "../../../js/admin/docService.js";
import { inject } from "vue";
import { DOC_TYPES, STATUS_LABELS, money, round2, todayISO } from "../../../js/admin/money.js";
import { overdueInvoices } from "../../../js/admin/reminders.js";

const docs = ref([]);
// Current business (from the URL, resolved by AdminGate).
const { business, link } = inject("admin");
const loading = ref(true);
const error = ref("");

// Remember filters for this browser (convenience only).
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem("adm-doc-filters") || "{}");
  } catch {
    return {};
  }
})();
const filters = reactive({ q: "", type: saved.type || "", status: saved.status || "" });
watch(filters, () => {
  try {
    localStorage.setItem("adm-doc-filters", JSON.stringify({ type: filters.type, status: filters.status }));
  } catch {}
});


const overdueIds = computed(() => new Set(overdueInvoices(docs.value, todayISO()).map((d) => d.id)));

const typeLabel = (d) => (d.type === "QUOTE" && d.quoteKind === "estimate" ? "Estimate" : DOC_TYPES[d.type] || d.type);

const filtered = computed(() => {
  const q = filters.q.trim().toLowerCase();
  return docs.value.filter((d) => {
    if (filters.type && d.type !== filters.type) return false;
    if (filters.status === "") {
      if (d.status === "void") return false; // default: everything except voided
    } else if (filters.status === "overdue") {
      if (!overdueIds.value.has(d.id)) return false;
    } else if (filters.status === "owing") {
      if (!(d.type === "INVOICE" && !["void", "unknown"].includes(d.status) && d.balance > 0.004)) return false;
    } else if (filters.status !== "all" && d.status !== filters.status) return false;
    if (!q) return true;
    const hay = [d.number, d.billTo?.clientName, d.billTo?.phone, d.billTo?.email, d.billTo?.address, d.promoLabel]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
});

// Totals of what is shown. Voided documents never count (even under "Voided" / "All").
// Invoiced = invoices + sales receipts - credit notes; owing = invoice balances
// (old invoices with no payment tracking excluded, as on the Overview).
const summary = computed(() => {
  let invoiced = 0;
  let paid = 0;
  let owing = 0;
  let estimated = false;
  for (const d of filtered.value) {
    if (d.status === "void") continue;
    if (d.type === "INVOICE" || d.type === "RECEIPT") {
      invoiced += Number(d.total) || 0;
      paid += Number(d.amountPaid) || 0;
      if (d.totalsEstimated) estimated = true;
      if (d.type === "INVOICE" && d.status !== "unknown" && d.balance > 0) owing += d.balance;
    } else if (d.type === "CREDIT_NOTE") invoiced -= Number(d.total) || 0;
  }
  return { invoiced: round2(invoiced), paid: round2(paid), owing: round2(owing), estimated };
});

const open = (id) => (window.location.href = link(`documents/${id}/`));

onMounted(async () => {
  try {
    docs.value = await listDocuments(business.value);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
</script>

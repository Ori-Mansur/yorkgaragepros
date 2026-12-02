<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Documents</h2>
          <span class="sub-brand">Invoices, quotes, receipts and credit notes</span>
        </div>
        <div class="adm-row">
          <a class="adm-btn" :href="`/admin/documents/new/?type=QUOTE&biz=${filters.biz || 'ygp'}`">+ Quote</a>
          <a class="adm-btn" :href="`/admin/documents/new/?type=INVOICE&biz=${filters.biz || 'ygp'}`">+ Invoice</a>
          <a class="adm-btn primary" :href="`/admin/documents/new/?type=RECEIPT&biz=${filters.biz || 'ygp'}`">+ Receipt</a>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Search
            </span><input v-model="filters.q" placeholder="Number, name, phone, email, address" />
          </label>
          <label class="input-wrapper"><span class="field-hint">Business
            </span><select v-model="filters.biz">
              <option value="">All businesses</option>
              <option v-for="b in businessList" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Type
            </span><select v-model="filters.type">
              <option value="">All types</option>
              <option v-for="(label, key) in DOC_TYPES" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Status
            </span><select v-model="filters.status">
              <option value="">Any status</option>
              <option value="owing">Balance owing</option>
              <option v-for="(label, key) in STATUS_LABELS" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
        </div>
      </section>

      <div class="adm-row" style="margin-bottom: 12px; gap: 20px">
        <span class="muted">{{ filtered.length }} shown</span>
        <span>Outstanding on shown invoices: <strong>{{ money(outstanding) }}</strong></span>
      </div>

      <section class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table">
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
                <td>
                  <strong>{{ d.number || "—" }}</strong>
                  <div class="muted" v-if="!filters.biz && businessList.length > 1" style="font-size: 11px">
                    {{ businesses[d.bizId]?.name }}
                  </div>
                </td>
                <td>{{ typeLabel(d) }}</td>
                <td>
                  {{ d.billTo?.clientName || "—" }}
                  <div class="muted" style="font-size: 11px">{{ d.billTo?.phone }}</div>
                </td>
                <td style="white-space: nowrap">{{ d.issueDate }}</td>
                <td class="num">{{ d.totalsEstimated ? "≈ " : "" }}{{ money(d.total) }}</td>
                <td class="num">{{ d.type === "CREDIT_NOTE" ? "" : money(d.amountPaid) }}</td>
                <td class="num">{{ d.type === "INVOICE" || d.type === "RECEIPT" ? money(d.balance) : "" }}</td>
                <td>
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
import { loadBusinesses, sortedBusinesses } from "../../../js/admin/businesses.js";
import { DOC_TYPES, STATUS_LABELS, money, round2 } from "../../../js/admin/money.js";

const docs = ref([]);
const businesses = ref({});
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
const filters = reactive({ q: "", biz: saved.biz || "", type: saved.type || "", status: saved.status || "" });
watch(filters, () => {
  try {
    localStorage.setItem("adm-doc-filters", JSON.stringify({ biz: filters.biz, type: filters.type, status: filters.status }));
  } catch {}
});

const businessList = computed(() => sortedBusinesses(businesses.value));

const typeLabel = (d) => (d.type === "QUOTE" && d.quoteKind === "estimate" ? "Estimate" : DOC_TYPES[d.type] || d.type);

const filtered = computed(() => {
  const q = filters.q.trim().toLowerCase();
  return docs.value.filter((d) => {
    if (filters.biz && d.bizId !== filters.biz) return false;
    if (filters.type && d.type !== filters.type) return false;
    if (filters.status === "owing") {
      if (!(d.type === "INVOICE" && !["void", "unknown"].includes(d.status) && d.balance > 0.004)) return false;
    } else if (filters.status && d.status !== filters.status) return false;
    if (!q) return true;
    const hay = [d.number, d.billTo?.clientName, d.billTo?.phone, d.billTo?.email, d.billTo?.address, d.promoLabel]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
});

const outstanding = computed(() =>
  round2(
    filtered.value
      .filter((d) => d.type === "INVOICE" && !["void", "unknown"].includes(d.status) && d.balance > 0)
      .reduce((s, d) => s + d.balance, 0)
  )
);

const open = (id) => (window.location.href = `/admin/documents/${id}/`);

onMounted(async () => {
  try {
    const [b, list] = await Promise.all([loadBusinesses(), listDocuments()]);
    businesses.value = b;
    docs.value = list;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
</script>

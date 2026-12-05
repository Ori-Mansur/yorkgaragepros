<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>{{ vendor?.name || "Vendor" }}</h2>
          <span class="sub-brand">{{ business.name }}: vendor expenses and yearly totals</span>
        </div>
        <div class="adm-row">
          <a class="adm-btn" :href="link('vendors/')">All vendors</a>
          <a v-if="vendor && !vendor.mergedInto" class="adm-btn primary" :href="link(`vendors/?edit=${vendor.id}`)">Edit</a>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="loading" class="muted">Loading…</p>

      <template v-if="vendor">
        <p v-if="vendor.mergedInto" class="adm-msg">
          Merged into <a :href="link(`vendors/${vendor.mergedInto}/`)" style="color: #fcd34d">another vendor</a>; its expenses moved there.
        </p>
        <section class="section-group">
          <div class="summary-card">
            <div class="summary-row"><span>Default category</span><span>{{ vendor.category || "—" }}</span></div>
            <div class="summary-row"><span>HST</span><span>{{ vendor.hstCharged === false ? "Does not charge HST" : "Charges HST" }}</span></div>
            <div class="summary-row"><span>GST/HST number</span><span>{{ vendor.hstNumber || "—" }}<span v-if="hstNumberIs9Only(vendor.hstNumber)" class="muted" style="font-size: 11px"> 9-digit only</span></span></div>
            <div class="summary-row"><span>Default payment</span><span>{{ vendor.paymentMethod || "—" }}</span></div>
            <div v-if="vendor.legalName" class="summary-row"><span>Business name</span><span>{{ vendor.legalName }}</span></div>
            <div v-if="vendor.address" class="summary-row"><span>Address</span><span>{{ vendor.address }}</span></div>
            <div v-if="vendor.phone" class="summary-row"><span>Phone</span><span>{{ vendor.phone }}</span></div>
            <div v-if="vendor.website" class="summary-row"><span>Website</span><span style="word-break: break-all">{{ vendor.website }}</span></div>
            <div v-if="vendor.aliases?.length" class="summary-row"><span>Other names</span><span>{{ vendor.aliases.join(", ") }}</span></div>
            <div class="summary-row"><span>Status</span><span>{{ vendor.mergedInto ? "Merged" : vendor.active === false ? "Inactive" : "Active" }}</span></div>
          </div>
          <p v-if="vendor.notes" class="muted" style="font-size: 13px; margin: 8px 0 0">{{ vendor.notes }}</p>
        </section>

        <section class="section-group">
          <label class="section-label">Yearly totals (business part; void and unconfirmed drafts not counted)</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead><tr><th>Year</th><th class="num">Expenses</th><th class="num">Subtotal</th><th class="num">HST paid</th><th class="num">Total</th></tr></thead>
              <tbody>
                <tr v-if="!years.length"><td colspan="5" class="muted">No expenses linked yet.</td></tr>
                <tr v-for="y in years" :key="y.year">
                  <td data-label="Year"><strong>{{ y.year }}</strong></td>
                  <td data-label="Expenses" class="num">{{ y.count }}</td>
                  <td data-label="Subtotal" class="num">{{ money(y.subtotal) }}</td>
                  <td data-label="HST paid" class="num">{{ money(y.hst) }}</td>
                  <td data-label="Total" class="num">{{ money(y.total) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="section-group">
          <label class="section-label">All expenses from {{ vendor.name }} ({{ expenses.length }})</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead><tr><th>Date</th><th>Category</th><th>Job</th><th class="num">Subtotal</th><th class="num">HST</th><th class="num">Total</th><th>Supplier HST #</th></tr></thead>
              <tbody>
                <tr v-if="!expenses.length"><td colspan="7" class="muted">None. Use “Link existing expenses” on the Vendors page.</td></tr>
                <tr v-for="e in expenses" :key="e.id" :style="e.voided ? 'opacity:.5' : ''">
                  <td data-label="Date" style="white-space: nowrap">
                    {{ e.date }}
                    <span v-if="e.voided" class="badge void">void</span>
                    <span v-else-if="e.draft" class="badge partially_paid">Needs receipt</span>
                  </td>
                  <td data-label="Category">{{ e.category || "—" }}</td>
                  <td data-label="Job">
                    <a v-if="e.jobId" :href="link(`documents/${e.jobId}/`)" style="color: #fcd34d">{{ e.jobNumber || "job" }}</a>
                    <span v-else class="muted">Overhead</span>
                  </td>
                  <td data-label="Subtotal" class="num">{{ money(e.subtotal) }}</td>
                  <td data-label="HST" class="num">{{ money(e.hst) }}</td>
                  <td data-label="Total" class="num">{{ money(e.total) }}</td>
                  <td data-label="Supplier HST #">
                    {{ e.vendorHstNumber || "" }}<span v-if="hstNumberIs9Only(e.vendorHstNumber)" class="muted" style="font-size: 11px"> 9-digit only</span>
                    <span v-if="!e.voided && e.hst > 0 && !e.vendorHstNumber" class="badge legacy">missing</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
      <p v-else-if="!loading && !error" class="adm-msg bad">Vendor not found.</p>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref } from "vue";
import { businessPart, countsExpense, hstNumberIs9Only } from "../../../js/admin/bookkeeping.js";
import { money } from "../../../js/admin/money.js";
import { loadVendor, loadVendorExpenses, vendorYearTotals } from "../../../js/admin/vendors.js";

const props = defineProps({ id: { type: String, required: true } });
const { business, link } = inject("admin");
const vendor = ref(null);
const expenses = ref([]);
const loading = ref(true);
const error = ref("");

const years = computed(() => vendorYearTotals(expenses.value, businessPart, countsExpense));

onMounted(async () => {
  try {
    const v = await loadVendor(props.id);
    if (v && v.bizId !== business.value.id) throw new Error("This vendor belongs to another business.");
    vendor.value = v;
    if (v) expenses.value = await loadVendorExpenses(business.value.id, v.id);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
</script>

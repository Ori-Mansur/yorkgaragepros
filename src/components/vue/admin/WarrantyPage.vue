<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Warranty</h2>
          <span class="sub-brand">{{ business.name }}: install dates and warranty expiries ({{ business.warrantyText || defaultText }} by default)</span>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Show</span>
            <select v-model="view">
              <option value="30">Expiring in the next 30 days</option>
              <option value="60">Expiring in the next 60 days</option>
              <option value="90">Expiring in the next 90 days</option>
              <option value="365">Expiring in the next year</option>
              <option value="expired">Expired</option>
              <option value="missing">Jobs with no install date</option>
              <option value="all">All jobs</option>
            </select>
          </label>
        </div>
        <p class="muted" style="font-size: 12px">Set the install date on each job's page; the warranty end fills in from the business default and can be changed per job.</p>
      </section>

      <section class="section-group">
        <label class="section-label">{{ shown.length }} job(s)</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Job</th><th>Customer</th><th>Installed</th><th>Warranty ends</th><th>Status</th></tr></thead>
            <tbody>
              <tr v-if="loading"><td colspan="5" class="muted">Loading…</td></tr>
              <tr v-else-if="!shown.length"><td colspan="5" class="muted">Nothing here.</td></tr>
              <tr v-for="d in shown" :key="d.id" class="click" @click="open(d.id)">
                <td data-label="Job"><strong>{{ d.number }}</strong></td>
                <td data-label="Customer">{{ d.billTo?.clientName || "—" }}<div class="muted" style="font-size: 11px">{{ d.billTo?.phone }}</div></td>
                <td data-label="Installed">{{ d.installDate || "—" }}</td>
                <td data-label="Warranty ends">{{ d.warrantyEndDate || "—" }}</td>
                <td data-label="Status">
                  <span v-if="!d.warrantyEndDate" class="badge unknown">Not set</span>
                  <span v-else-if="d.days < 0" class="badge void">Expired {{ -d.days }} days ago</span>
                  <span v-else-if="d.days <= 30" class="badge partially_paid">{{ d.days }} days left</span>
                  <span v-else class="badge paid">{{ d.days }} days left</span>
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
import { computed, inject, onMounted, ref } from "vue";
import { listDocuments } from "../../../js/admin/docService.js";
import { daysUntil } from "../../../js/admin/bookkeeping.js";

const { business, link } = inject("admin");
const defaultText = "1 year parts and labour";
const docs = ref([]);
const view = ref("90");
const loading = ref(true);
const error = ref("");

const jobs = computed(() =>
  docs.value
    .filter((d) => ["INVOICE", "RECEIPT"].includes(d.type) && d.status !== "void")
    .map((d) => ({ ...d, days: daysUntil(d.warrantyEndDate) }))
);
const shown = computed(() => {
  const v = view.value;
  let list = jobs.value;
  if (v === "missing") list = list.filter((d) => !d.installDate);
  else if (v === "expired") list = list.filter((d) => d.warrantyEndDate && d.days < 0);
  else if (v !== "all") list = list.filter((d) => d.warrantyEndDate && d.days >= 0 && d.days <= Number(v));
  return list.sort((a, b) => String(a.warrantyEndDate || "9999").localeCompare(String(b.warrantyEndDate || "9999")));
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

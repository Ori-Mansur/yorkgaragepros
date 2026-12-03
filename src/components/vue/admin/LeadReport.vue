<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Lead sources</h2>
          <span class="sub-brand">{{ business.name }}: jobs, revenue, lead cost and profit per lead source</span>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">From</span><input type="date" v-model="from" /></label>
          <label class="input-wrapper"><span class="field-hint">To</span><input type="date" v-model="to" /></label>
        </div>
        <p class="muted" style="font-size: 12px">
          A job is an invoice or sales receipt issued in the period (void ones excluded; credit notes reduce revenue). Lead source, lead cost and profit come
          from each job's internal "Lead &amp; profit" panel. Profit is revenue before HST minus supplier, job and lead costs.
        </p>
      </section>

      <p v-if="loading" class="muted">Loading…</p>
      <section v-else class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Lead source</th>
                <th class="num">Jobs</th>
                <th class="num">Revenue (before HST)</th>
                <th class="num">Lead cost</th>
                <th class="num">Profit</th>
                <th class="num">Lead cost per job</th>
                <th class="num">Revenue per $1 of leads</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in rows" :key="r.source">
                <td data-label="Lead source"><strong>{{ r.source }}</strong></td>
                <td data-label="Jobs" class="num">{{ r.jobs }}</td>
                <td data-label="Revenue (before HST)" class="num">{{ money(r.revenue) }}</td>
                <td data-label="Lead cost" class="num">{{ money(r.leadCost) }}</td>
                <td data-label="Profit" class="num">{{ money(r.profit) }}<span v-if="r.noCosting" class="muted" title="Jobs without costing count supplier and job costs as $0"> *</span></td>
                <td data-label="Lead cost per job" class="num">{{ r.jobs ? money(r.leadCost / r.jobs) : "—" }}</td>
                <td data-label="Revenue per $1 of leads" class="num">{{ r.leadCost > 0 ? `$${(r.revenue / r.leadCost).toFixed(2)}` : "—" }}</td>
              </tr>
              <tr v-if="rows.length">
                <td data-label="Lead source"><strong>Total</strong></td>
                <td data-label="Jobs" class="num"><strong>{{ total.jobs }}</strong></td>
                <td data-label="Revenue (before HST)" class="num"><strong>{{ money(total.revenue) }}</strong></td>
                <td data-label="Lead cost" class="num"><strong>{{ money(total.leadCost) }}</strong></td>
                <td data-label="Profit" class="num"><strong>{{ money(total.profit) }}</strong></td>
                <td data-label="Lead cost per job"></td>
                <td data-label="Revenue per $1 of leads"></td>
              </tr>
              <tr v-else><td colspan="7" class="muted">No jobs in this period.</td></tr>
            </tbody>
          </table>
        </div>
        <p v-if="rows.some((r) => r.noCosting)" class="muted" style="font-size: 12px">* Some jobs (e.g. old records) have no costing; their supplier and job costs count as $0.</p>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref } from "vue";
import { collectionGroup, getDocs, query, where } from "firebase/firestore";
import { db } from "../../../js/firebase.js";
import { listDocuments } from "../../../js/admin/docService.js";
import { bookHst, money, round2 } from "../../../js/admin/money.js";

const { business } = inject("admin");
const year = new Date().getFullYear();
const from = ref(`${year}-01-01`);
const to = ref(`${year}-12-31`);
const docs = ref([]);
const costing = ref({});
const loading = ref(true);
const error = ref("");

onMounted(async () => {
  try {
    const [list, priv] = await Promise.all([
      listDocuments(business.value),
      getDocs(query(collectionGroup(db, "private"), where("bizId", "==", business.value.id))),
    ]);
    docs.value = list;
    const map = {};
    priv.forEach((d) => d.id === "costing" && d.ref.parent.parent && (map[d.ref.parent.parent.id] = d.data()));
    costing.value = map;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

const rows = computed(() => {
  const inRange = (d) => d.issueDate && d.issueDate >= from.value && d.issueDate <= to.value;
  const byId = Object.fromEntries(docs.value.map((d) => [d.id, d]));
  const out = {};
  const row = (source) => (out[source] ||= { source, jobs: 0, revenue: 0, leadCost: 0, profit: 0, noCosting: false });
  for (const d of docs.value) {
    if (d.status === "void" || !inRange(d)) continue;
    if (d.type === "INVOICE" || d.type === "RECEIPT") {
      const c = costing.value[d.id];
      const r = row(c?.leadSource || "Not set");
      const revenue = round2(d.total - bookHst(d));
      const lead = Number(c?.leadCost) || 0;
      r.jobs += 1;
      r.revenue = round2(r.revenue + revenue);
      r.leadCost = round2(r.leadCost + lead);
      if (c?.summary && typeof c.summary.profit === "number") {
        // Profit saved at issue used the lead cost at that time; use the current one.
        r.profit = round2(r.profit + c.summary.profit + (Number(c.summary.leadCost) || 0) - lead);
      } else {
        r.profit = round2(r.profit + revenue - lead);
        r.noCosting = true;
      }
    } else if (d.type === "CREDIT_NOTE") {
      // A credit reduces the revenue (and profit) of the original job's source.
      const c = costing.value[d.revisesDocId] || costing.value[byId[d.revisesDocId]?.convertedFrom];
      const r = row(c?.leadSource || "Not set");
      const credit = round2(d.total - bookHst(d));
      r.revenue = round2(r.revenue - credit);
      r.profit = round2(r.profit - credit);
    }
  }
  return Object.values(out).sort((a, b) => b.revenue - a.revenue);
});

const total = computed(() =>
  rows.value.reduce(
    (t, r) => ({ jobs: t.jobs + r.jobs, revenue: round2(t.revenue + r.revenue), leadCost: round2(t.leadCost + r.leadCost), profit: round2(t.profit + r.profit) }),
    { jobs: 0, revenue: 0, leadCost: 0, profit: 0 }
  )
);
</script>

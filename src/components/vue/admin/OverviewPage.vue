<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Overview</h2>
          <span class="sub-brand">All businesses together and each on its own (one sole-proprietor tax return)</span>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">From</span><input type="date" v-model="from" /></label>
          <label class="input-wrapper"><span class="field-hint">To</span><input type="date" v-model="to" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Monthly breakdown for</span>
            <select v-model="scope">
              <option value="">All businesses</option>
              <option v-for="b in list" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </label>
        </div>
        <p class="muted" style="font-size: 12px">
          Revenue and HST are from invoices and sales receipts issued in the period, less credit notes (void documents excluded). Payments
          received are by payment date. Outstanding is as of today.
          <template v-if="estimated"> {{ estimated }} old record(s) have recalculated totals (≈).</template>
        </p>
      </section>

      <p v-if="loading" class="muted">Loading…</p>
      <template v-else>
        <section class="section-group">
          <label class="section-label">{{ from }} to {{ to }}</label>
          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead>
                <tr>
                  <th></th>
                  <th v-for="c in columns" :key="c.id" class="num">{{ c.name }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in ROWS" :key="r.key">
                  <td>{{ r.label }}</td>
                  <td v-for="c in columns" :key="c.id" class="num" :class="{ muted: r.pending }">
                    {{ r.pending ? "not tracked yet" : money(totals[c.id]?.[r.key] || 0) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="muted" style="font-size: 12px">Expenses, HST paid (input tax credits) and mileage fill in once those phases are built. Net profit is before expenses until then.</p>
        </section>

        <section class="section-group">
          <label class="section-label">By month · {{ scope ? businesses[scope]?.name : "all businesses" }}</label>
          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th class="num">Revenue (before HST)</th>
                  <th class="num">HST collected</th>
                  <th class="num">Payments received</th>
                  <th class="num">Expenses</th>
                  <th class="num">HST paid</th>
                  <th class="num">Net profit</th>
                  <th class="num">Mileage</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="m in months" :key="m.key">
                  <td>{{ m.label }}</td>
                  <td class="num">{{ money(m.revenue) }}</td>
                  <td class="num">{{ money(m.hst) }}</td>
                  <td class="num">{{ money(m.received) }}</td>
                  <td class="num muted">—</td>
                  <td class="num muted">—</td>
                  <td class="num">{{ money(m.revenue) }}</td>
                  <td class="num muted">—</td>
                </tr>
                <tr>
                  <td><strong>Total</strong></td>
                  <td class="num"><strong>{{ money(monthTotal.revenue) }}</strong></td>
                  <td class="num"><strong>{{ money(monthTotal.hst) }}</strong></td>
                  <td class="num"><strong>{{ money(monthTotal.received) }}</strong></td>
                  <td class="num muted">—</td>
                  <td class="num muted">—</td>
                  <td class="num"><strong>{{ money(monthTotal.revenue) }}</strong></td>
                  <td class="num muted">—</td>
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
import { computed, inject, onMounted, ref } from "vue";
import { collection, getDocs } from "firebase/firestore";
import { db } from "../../../js/firebase.js";
import { sortedBusinesses } from "../../../js/admin/businesses.js";
import { money, normalizeDoc, round2 } from "../../../js/admin/money.js";

const { businesses } = inject("admin");
const list = computed(() => sortedBusinesses(businesses.value));
const year = new Date().getFullYear();
const from = ref(`${year}-01-01`);
const to = ref(`${year}-12-31`);
const scope = ref("");
const docs = ref([]);
const payments = ref([]);
const loading = ref(true);
const error = ref("");

const ROWS = [
  { key: "revenue", label: "Revenue (before HST)" },
  { key: "hst", label: "HST collected" },
  { key: "received", label: "Payments received" },
  { key: "tips", label: "Tips received" },
  { key: "expenses", label: "Expenses", pending: true },
  { key: "hstPaid", label: "HST paid on expenses", pending: true },
  { key: "net", label: "Net profit (before expenses)" },
  { key: "outstanding", label: "Outstanding (today)" },
  { key: "mileage", label: "Mileage (km)", pending: true },
];

const columns = computed(() => [{ id: "__all", name: "All businesses" }, ...list.value]);
const inRange = (d) => d && d >= from.value && d <= to.value;
// Credit notes reduce revenue and HST.
const sign = (d) => (d.type === "CREDIT_NOTE" ? -1 : 1);
const sales = computed(() => docs.value.filter((d) => ["INVOICE", "RECEIPT", "CREDIT_NOTE"].includes(d.type) && d.status !== "void"));
const estimated = computed(() => sales.value.filter((d) => d.totalsEstimated && inRange(d.issueDate)).length);

const totals = computed(() => {
  const out = {};
  const add = (biz, key, v) => {
    for (const id of [biz, "__all"]) {
      out[id] = out[id] || {};
      out[id][key] = round2((out[id][key] || 0) + v);
    }
  };
  for (const d of sales.value) {
    if (!inRange(d.issueDate)) continue;
    add(d.bizId, "revenue", sign(d) * (d.total - d.hst));
    add(d.bizId, "hst", sign(d) * d.hst);
  }
  for (const p of payments.value) {
    if (p.voided || !inRange(p.date)) continue;
    add(p.bizId, "received", Number(p.amount) || 0);
    add(p.bizId, "tips", Number(p.tip) || 0);
  }
  for (const d of docs.value) {
    if (d.type === "INVOICE" && !["void", "unknown"].includes(d.status) && d.balance > 0) add(d.bizId, "outstanding", d.balance);
  }
  for (const id of Object.keys(out)) out[id].net = out[id].revenue || 0;
  return out;
});

const months = computed(() => {
  const rows = [];
  const start = new Date(`${from.value}T00:00:00`);
  const end = new Date(`${to.value}T00:00:00`);
  if (isNaN(start) || isNaN(end) || start > end) return rows;
  for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= end; d.setMonth(d.getMonth() + 1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    rows.push({ key, label: d.toLocaleString("en-CA", { month: "long", year: "numeric" }), revenue: 0, hst: 0, received: 0 });
  }
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  const mine = (bizId) => !scope.value || bizId === scope.value;
  for (const d of sales.value) {
    const r = inRange(d.issueDate) && mine(d.bizId) && byKey[d.issueDate.slice(0, 7)];
    if (!r) continue;
    r.revenue = round2(r.revenue + sign(d) * (d.total - d.hst));
    r.hst = round2(r.hst + sign(d) * d.hst);
  }
  for (const p of payments.value) {
    const r = !p.voided && inRange(p.date) && mine(p.bizId) && byKey[String(p.date).slice(0, 7)];
    if (r) r.received = round2(r.received + (Number(p.amount) || 0));
  }
  return rows;
});
const monthTotal = computed(() =>
  months.value.reduce((t, m) => ({ revenue: round2(t.revenue + m.revenue), hst: round2(t.hst + m.hst), received: round2(t.received + m.received) }), { revenue: 0, hst: 0, received: 0 })
);

onMounted(async () => {
  try {
    // Owner only: reads every business (the rules allow nothing less for this page).
    const legacyOwner = Object.values(businesses.value).find((b) => b.ownsLegacyRecords)?.id || null;
    const [d, p] = await Promise.all([getDocs(collection(db, "documents")), getDocs(collection(db, "payments"))]);
    docs.value = d.docs.map((x) => ({ id: x.id, ...normalizeDoc(x.data(), legacyOwner) })).filter((x) => x.bizId);
    payments.value = p.docs.map((x) => ({ id: x.id, ...x.data() }));
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
</script>

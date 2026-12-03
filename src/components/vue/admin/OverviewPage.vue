<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Overview</h2>
          <span class="sub-brand">All businesses together and each on its own (one sole-proprietor tax return)</span>
        </div>
        <a class="adm-btn primary" href="/admin/overview/export/">Accountant export</a>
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
            <table class="adm-table cards">
              <thead>
                <tr>
                  <th></th>
                  <th v-for="c in columns" :key="c.id" class="num">{{ c.name }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in ROWS" :key="r.key">
                  <td><strong>{{ r.label }}</strong></td>
                  <td v-for="c in columns" :key="c.id" class="num" :class="{ muted: r.pending }" :data-label="c.name">
                    {{ r.pending ? "not tracked yet" : r.km ? `${Number(totals[c.id]?.[r.key] || 0).toLocaleString("en-CA")} km` : money(totals[c.id]?.[r.key] || 0) }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="muted" style="font-size: 12px">
            Expenses and HST paid count only the business part of each receipt (void ones excluded). Net profit (before partner share) =
            revenue before HST minus expenses. My share = that minus partner payouts made in the period. Both are shown; your accountant
            decides how the partner share is reported. Mileage is business km from each logbook.
          </p>
        </section>

        <section class="section-group">
          <label class="section-label">By month · {{ scope ? businesses[scope]?.name : "all businesses" }}</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead>
                <tr>
                  <th>Month</th>
                  <th class="num">Revenue (before HST)</th>
                  <th class="num">HST collected</th>
                  <th class="num">Payments received</th>
                  <th class="num">Expenses</th>
                  <th class="num">HST paid</th>
                  <th class="num">Net profit (before partner share)</th>
                  <th class="num">My share (after payouts)</th>
                  <th class="num">Mileage</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="m in months" :key="m.key">
                  <td data-label="Month">{{ m.label }}</td>
                  <td data-label="Revenue (before HST)" class="num">{{ money(m.revenue) }}</td>
                  <td data-label="HST collected" class="num">{{ money(m.hst) }}</td>
                  <td data-label="Payments received" class="num">{{ money(m.received) }}</td>
                  <td data-label="Expenses" class="num">{{ money(m.expenses) }}</td>
                  <td data-label="HST paid" class="num">{{ money(m.hstPaid) }}</td>
                  <td data-label="Net profit (before partner share)" class="num">{{ money(m.revenue - m.expenses) }}</td>
                  <td data-label="My share (after payouts)" class="num">{{ money(m.revenue - m.expenses - m.payouts) }}</td>
                  <td data-label="Mileage" class="num">{{ m.km.toLocaleString("en-CA") }} km</td>
                </tr>
                <tr>
                  <td data-label="Month"><strong>Total</strong></td>
                  <td data-label="Revenue (before HST)" class="num"><strong>{{ money(monthTotal.revenue) }}</strong></td>
                  <td data-label="HST collected" class="num"><strong>{{ money(monthTotal.hst) }}</strong></td>
                  <td data-label="Payments received" class="num"><strong>{{ money(monthTotal.received) }}</strong></td>
                  <td data-label="Expenses" class="num"><strong>{{ money(monthTotal.expenses) }}</strong></td>
                  <td data-label="HST paid" class="num"><strong>{{ money(monthTotal.hstPaid) }}</strong></td>
                  <td data-label="Net profit (before partner share)" class="num"><strong>{{ money(monthTotal.revenue - monthTotal.expenses) }}</strong></td>
                  <td data-label="My share (after payouts)" class="num"><strong>{{ money(monthTotal.revenue - monthTotal.expenses - monthTotal.payouts) }}</strong></td>
                  <td data-label="Mileage" class="num"><strong>{{ monthTotal.km.toLocaleString("en-CA") }} km</strong></td>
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
import { businessPart } from "../../../js/admin/bookkeeping.js";
import { sortedBusinesses } from "../../../js/admin/businesses.js";
import { bookHst, money, normalizeDoc, round2 } from "../../../js/admin/money.js";

const { businesses } = inject("admin");
const list = computed(() => sortedBusinesses(businesses.value));
const year = new Date().getFullYear();
const from = ref(`${year}-01-01`);
const to = ref(`${year}-12-31`);
const scope = ref("");
const docs = ref([]);
const payments = ref([]);
const expenses = ref([]);
const trips = ref([]);
const payouts = ref([]);
const loading = ref(true);
const error = ref("");

const ROWS = [
  { key: "revenue", label: "Revenue (before HST)" },
  { key: "hst", label: "HST collected" },
  { key: "received", label: "Payments received" },
  { key: "tips", label: "Tips received" },
  { key: "expenses", label: "Expenses (before HST)" },
  { key: "hstPaid", label: "HST paid on expenses (ITCs)" },
  { key: "net", label: "Net profit (before partner share)" },
  { key: "partnerPayouts", label: "Partner payouts" },
  { key: "myShare", label: "My share (after partner payouts)" },
  { key: "outstanding", label: "Outstanding (today)" },
  { key: "mileage", label: "Mileage (business km)", km: true },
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
    add(d.bizId, "revenue", sign(d) * (d.total - bookHst(d)));
    add(d.bizId, "hst", sign(d) * bookHst(d));
  }
  for (const p of payments.value) {
    if (p.voided || !inRange(p.date)) continue;
    add(p.bizId, "received", Number(p.amount) || 0);
    add(p.bizId, "tips", Number(p.tip) || 0);
  }
  for (const d of docs.value) {
    if (d.type === "INVOICE" && !["void", "unknown"].includes(d.status) && d.balance > 0) add(d.bizId, "outstanding", d.balance);
  }
  for (const e of expenses.value) {
    if (e.voided || !inRange(e.date)) continue;
    const b = businessPart(e);
    add(e.bizId, "expenses", b.subtotal);
    add(e.bizId, "hstPaid", b.hst);
  }
  for (const t of trips.value) if (!t.voided && t.isBusiness !== false && inRange(t.date)) add(t.bizId, "mileage", Number(t.km) || 0);
  for (const p of payouts.value) if (!p.voided && inRange(p.date)) add(p.bizId, "partnerPayouts", Number(p.amount) || 0);
  for (const id of Object.keys(out)) {
    out[id].net = round2((out[id].revenue || 0) - (out[id].expenses || 0));
    out[id].myShare = round2(out[id].net - (out[id].partnerPayouts || 0));
  }
  return out;
});

const months = computed(() => {
  const rows = [];
  const start = new Date(`${from.value}T00:00:00`);
  const end = new Date(`${to.value}T00:00:00`);
  if (isNaN(start) || isNaN(end) || start > end) return rows;
  for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d <= end; d.setMonth(d.getMonth() + 1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    rows.push({ key, label: d.toLocaleString("en-CA", { month: "long", year: "numeric" }), revenue: 0, hst: 0, received: 0, expenses: 0, hstPaid: 0, km: 0, payouts: 0 });
  }
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  const mine = (bizId) => !scope.value || bizId === scope.value;
  for (const d of sales.value) {
    const r = inRange(d.issueDate) && mine(d.bizId) && byKey[d.issueDate.slice(0, 7)];
    if (!r) continue;
    r.revenue = round2(r.revenue + sign(d) * (d.total - bookHst(d)));
    r.hst = round2(r.hst + sign(d) * bookHst(d));
  }
  for (const p of payments.value) {
    const r = !p.voided && inRange(p.date) && mine(p.bizId) && byKey[String(p.date).slice(0, 7)];
    if (r) r.received = round2(r.received + (Number(p.amount) || 0));
  }
  for (const e of expenses.value) {
    const r = !e.voided && inRange(e.date) && mine(e.bizId) && byKey[String(e.date).slice(0, 7)];
    if (!r) continue;
    const b = businessPart(e);
    r.expenses = round2(r.expenses + b.subtotal);
    r.hstPaid = round2(r.hstPaid + b.hst);
  }
  for (const t of trips.value) {
    const r = !t.voided && t.isBusiness !== false && inRange(t.date) && mine(t.bizId) && byKey[String(t.date).slice(0, 7)];
    if (r) r.km = round2(r.km + (Number(t.km) || 0));
  }
  for (const p of payouts.value) {
    const r = !p.voided && inRange(p.date) && mine(p.bizId) && byKey[String(p.date).slice(0, 7)];
    if (r) r.payouts = round2(r.payouts + (Number(p.amount) || 0));
  }
  return rows;
});
const monthTotal = computed(() =>
  months.value.reduce(
    (t, m) => ({
      revenue: round2(t.revenue + m.revenue),
      hst: round2(t.hst + m.hst),
      received: round2(t.received + m.received),
      expenses: round2(t.expenses + m.expenses),
      hstPaid: round2(t.hstPaid + m.hstPaid),
      km: round2(t.km + m.km),
      payouts: round2(t.payouts + m.payouts),
    }),
    { revenue: 0, hst: 0, received: 0, expenses: 0, hstPaid: 0, km: 0, payouts: 0 }
  )
);

onMounted(async () => {
  try {
    // Owner only: reads every business (the rules allow nothing less for this page).
    const legacyOwner = Object.values(businesses.value).find((b) => b.ownsLegacyRecords)?.id || null;
    const [d, p, e, t, po] = await Promise.all(
      ["documents", "payments", "expenses", "mileage", "partnerPayouts"].map((c) => getDocs(collection(db, c)))
    );
    expenses.value = e.docs.map((x) => ({ id: x.id, ...x.data() }));
    trips.value = t.docs.map((x) => ({ id: x.id, ...x.data() }));
    payouts.value = po.docs.map((x) => ({ id: x.id, ...x.data() }));
    docs.value = d.docs.map((x) => ({ id: x.id, ...normalizeDoc(x.data(), legacyOwner) })).filter((x) => x.bizId);
    payments.value = p.docs.map((x) => ({ id: x.id, ...x.data() }));
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
</script>

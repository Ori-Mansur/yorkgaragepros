<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Mileage</h2>
          <span class="sub-brand">{{ business.name }} logbook</span>
        </div>
        <button class="adm-btn primary" @click="openForm(null)">+ Trip</button>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group">
        <label class="section-label">Year</label>
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Year</span>
            <select v-model.number="year">
              <option v-for="y in years" :key="y" :value="y">{{ y }}</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Odometer, start of year (km)</span><input type="number" inputmode="numeric" v-model="yearDoc.startOdometer" /></label>
          <label class="input-wrapper"><span class="field-hint">Odometer, end of year (km)</span><input type="number" inputmode="numeric" v-model="yearDoc.endOdometer" /></label>
          <label class="input-wrapper"><span class="field-hint">Estimate rate ($/km)</span><input type="number" inputmode="decimal" step="0.01" v-model="yearDoc.estimateRate" placeholder="e.g. CRA rate" /></label>
        </div>
        <button class="adm-btn" style="margin-top: 10px" :disabled="busy" @click="saveYear">Save {{ year }} readings</button>
        <div class="summary-card" style="margin-top: 14px">
          <div class="summary-row"><span>Business km (logbook)</span><span>{{ km(summary.businessKm) }}</span></div>
          <div class="summary-row"><span>Total km driven (odometer)</span><span>{{ summary.totalKm == null ? "enter both readings" : km(summary.totalKm) }}</span></div>
          <div class="summary-row total-row"><span>Business use</span><span class="total-amount">{{ summary.businessPct == null ? "—" : `${summary.businessPct}%` }}</span></div>
          <div class="summary-row">
            <span>Per-km figure <span class="badge unknown">estimate only</span></span>
            <span>{{ summary.estimate == null ? "enter a rate" : money(summary.estimate) }}</span>
          </div>
        </div>
        <p class="muted" style="font-size: 12px">
          The per-km figure is only an estimate (business km x the rate you enter). Self-employed vehicle costs are usually claimed as actual
          costs x business-use %; your accountant decides the method.
        </p>
      </section>

      <section class="section-group">
        <label class="section-label">{{ yearTrips.length }} trip(s) in {{ year }}</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Date</th><th>From → To</th><th class="num">Km</th><th>Purpose</th><th>Job</th><th>Type</th><th></th></tr></thead>
            <tbody>
              <tr v-if="loading"><td colspan="7" class="muted">Loading…</td></tr>
              <tr v-else-if="!yearTrips.length"><td colspan="7" class="muted">No trips in {{ year }} yet.</td></tr>
              <tr v-for="t in yearTrips" :key="t.id">
                <td data-label="Date" style="white-space: nowrap">{{ t.date }}</td>
                <td data-label="From → To">{{ t.from || "—" }} → {{ t.to || "—" }}</td>
                <td data-label="Km" class="num">{{ km(t.km) }}</td>
                <td data-label="Purpose">{{ t.purpose || "—" }}</td>
                <td data-label="Job">
                  <a v-if="t.jobId" :href="link(`documents/${t.jobId}/`)" style="color: #fcd34d">{{ t.jobNumber || "job" }}</a>
                  <span v-else class="muted">—</span>
                </td>
                <td data-label="Type"><span class="badge" :class="t.isBusiness === false ? 'unknown' : 'paid'">{{ t.isBusiness === false ? "Personal" : "Business" }}</span></td>
                <td>
                  <div class="adm-row">
                    <button class="adm-btn small" @click="openForm(t)">Edit</button>
                    <button class="adm-btn small danger" @click="voidIt(t)">Void</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <div v-if="form" class="adm-dialog" @click.self="form = null">
      <div class="adm-stack">
        <h3>{{ form.id ? "Edit trip" : "New trip" }} · {{ business.name }}</h3>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Date</span><input type="date" v-model="form.date" /></label>
          <label class="input-wrapper"><span class="field-hint">Km</span><input type="number" inputmode="decimal" step="0.1" v-model.number="form.km" /></label>
          <label class="input-wrapper"><span class="field-hint">From</span><input v-model="form.from" placeholder="e.g. Home" /></label>
          <label class="input-wrapper"><span class="field-hint">To</span><input v-model="form.to" placeholder="e.g. Customer, supplier" /></label>
          <label class="input-wrapper span-all"><span class="field-hint">Purpose</span><input v-model="form.purpose" placeholder="e.g. Install, pick up door" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Job (optional)</span>
            <select v-model="form.jobId">
              <option value="">No job (e.g. supplier run)</option>
              <option v-for="j in jobs" :key="j.id" :value="j.id">{{ j.label }}</option>
            </select>
          </label>
          <label class="adm-row" style="font-size: 14px; gap: 8px"><input type="checkbox" v-model="form.isBusiness" /> Business trip</label>
        </div>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" :disabled="busy" @click="save">Save trip</button>
          <button class="adm-btn" @click="form = null">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref, watch } from "vue";
import { listDocuments } from "../../../js/admin/docService.js";
import { loadMileageYear, loadTrips, saveMileageYear, saveTrip, voidTrip } from "../../../js/admin/expenses.js";
import { mileageYear } from "../../../js/admin/bookkeeping.js";
import { money, todayISO } from "../../../js/admin/money.js";

const { business, link } = inject("admin");
const now = new Date().getFullYear();
const years = [now, now - 1, now - 2];
const year = ref(now);
const trips = ref([]);
const jobs = ref([]);
const yearDoc = ref({ startOdometer: "", endOdometer: "", estimateRate: "" });
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");
const form = ref(null);

const km = (v) => `${Number(v || 0).toLocaleString("en-CA", { maximumFractionDigits: 1 })} km`;
const yearTrips = computed(() => trips.value.filter((t) => !t.voided && String(t.date).startsWith(String(year.value))));
const summary = computed(() => mileageYear(yearTrips.value, yearDoc.value));

async function loadYear() {
  const y = await loadMileageYear(business.value.id, year.value);
  yearDoc.value = { startOdometer: y.startOdometer ?? "", endOdometer: y.endOdometer ?? "", estimateRate: y.estimateRate ?? "" };
}
async function load() {
  try {
    const [t, docs] = await Promise.all([loadTrips(business.value.id), listDocuments(business.value)]);
    trips.value = t;
    jobs.value = docs
      .filter((d) => ["INVOICE", "RECEIPT", "QUOTE"].includes(d.type) && d.status !== "void" && !d.legacy)
      .map((d) => ({ id: d.id, number: d.number, label: `${d.number} · ${d.billTo?.clientName || ""}` }));
    await loadYear();
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(year, () => loadYear().catch((e) => (error.value = e.message)));

function openForm(t) {
  dlgError.value = "";
  form.value = t ? { ...t, jobId: t.jobId || "" } : { date: todayISO(), km: "", from: "", to: "", purpose: "", jobId: "", isBusiness: true };
}

async function save() {
  busy.value = true;
  dlgError.value = "";
  try {
    const job = jobs.value.find((j) => j.id === form.value.jobId);
    await saveTrip(business.value.id, { ...form.value, jobId: form.value.jobId || null, jobNumber: job?.number || "" });
    form.value = null;
    notice.value = "Trip saved.";
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function saveYear() {
  busy.value = true;
  try {
    await saveMileageYear(business.value.id, year.value, yearDoc.value);
    notice.value = `${year.value} readings saved.`;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function voidIt(t) {
  const reason = prompt(`Void the ${t.km} km trip on ${t.date}? Reason:`);
  if (!reason) return;
  try {
    await voidTrip(t.id, reason);
    await load();
  } catch (e) {
    error.value = e.message;
  }
}
</script>

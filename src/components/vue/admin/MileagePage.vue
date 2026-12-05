<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Mileage</h2>
          <span class="sub-brand">{{ business.name }} logbook · vehicles are shared by all businesses</span>
        </div>
        <button class="adm-btn primary" :disabled="!activeVehicles.length" @click="openForm(null)">+ Trip</button>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>
      <p v-if="!loading && !activeVehicles.length" class="adm-msg">
        No vehicles yet. {{ access.owner ? "Add them in Settings > Vehicles." : "Ask the owner to add them in Settings > Vehicles." }}
      </p>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Year</span>
            <select v-model.number="year"><option v-for="y in years" :key="y" :value="y">{{ y }}</option></select>
          </label>
        </div>
      </section>

      <!-- one card per vehicle: odometer, business-use % -->
      <section class="section-group" v-for="v in activeVehicles.filter((x) => yearDocs[x.id])" :key="v.id">
        <label class="section-label">{{ v.name }}{{ v.plate ? ` · ${v.plate}` : "" }}{{ v.make ? ` · ${[v.year, v.make, v.model, v.trim].filter(Boolean).join(" ")}` : "" }}</label>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Odometer, start of {{ year }} (km)</span><input type="number" inputmode="numeric" v-model="yearDocs[v.id].startOdometer" /></label>
          <label class="input-wrapper"><span class="field-hint">Odometer, end of {{ year }} (km)</span><input type="number" inputmode="numeric" v-model="yearDocs[v.id].endOdometer" /></label>
          <label class="input-wrapper"><span class="field-hint">Estimate rate ($/km)</span><input type="number" inputmode="decimal" step="0.01" v-model="yearDocs[v.id].estimateRate" placeholder="e.g. CRA rate" /></label>
        </div>
        <button class="adm-btn" style="margin-top: 10px" :disabled="busy" @click="saveYear(v)">Save {{ v.name }} {{ year }} readings</button>
        <div class="summary-card" style="margin-top: 14px">
          <div class="summary-row"><span>Total km driven (odometer)</span><span>{{ summaries[v.id].totalKm == null ? "enter both readings" : km(summaries[v.id].totalKm) }}</span></div>
          <template v-if="seesAll">
            <div class="summary-row" v-for="(k, bizId) in summaries[v.id].byBiz" :key="bizId">
              <span>Business km · {{ businesses[bizId]?.name || "other" }}</span>
              <span>{{ km(k) }}<template v-if="summaries[v.id].byBizPct[bizId] != null"> ({{ summaries[v.id].byBizPct[bizId] }}%)</template></span>
            </div>
            <div class="summary-row"><span>Personal km logged</span><span>{{ km(summaries[v.id].personalLogged) }}</span></div>
            <div class="summary-row total-row">
              <span>Business use, all businesses</span>
              <span class="total-amount">{{ summaries[v.id].businessPct == null ? "—" : `${summaries[v.id].businessPct}%` }}</span>
            </div>
          </template>
          <template v-else>
            <div class="summary-row total-row">
              <span>{{ business.name }} business km</span>
              <span class="total-amount">{{ km(summaries[v.id].byBiz[business.id] || 0) }}<template v-if="summaries[v.id].byBizPct[business.id] != null"> ({{ summaries[v.id].byBizPct[business.id] }}%)</template></span>
            </div>
          </template>
          <div class="summary-row">
            <span>Per-km figure <span class="badge unknown">estimate only</span></span>
            <span>{{ summaries[v.id].estimate == null ? "enter a rate" : money(summaries[v.id].estimate) }}</span>
          </div>
        </div>
      </section>
      <p class="muted" style="font-size: 12px">
        Business use = business km (all businesses) / total km on the odometer. The per-km figure is only an estimate (business km x your
        rate); self-employed vehicle costs are usually claimed as actual costs x business-use %. Your accountant decides the method.
      </p>

      <section class="section-group">
        <label class="section-label">{{ yearTrips.length }} {{ business.name }} trip(s) in {{ year }}</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th>Date</th><th>Vehicle</th><th>From → To</th><th class="num">Km</th><th>Purpose</th><th>Job</th><th>Type</th><th></th></tr></thead>
            <tbody>
              <tr v-if="loading"><td colspan="8" class="muted">Loading…</td></tr>
              <tr v-else-if="!yearTrips.length"><td colspan="8" class="muted">No trips in {{ year }} yet.</td></tr>
              <tr v-for="t in yearTrips" :key="t.id">
                <td data-label="Date" style="white-space: nowrap">{{ t.date }}</td>
                <td data-label="Vehicle">{{ t.vehicleName || vehicleName(t.vehicleId) || "—" }}</td>
                <td data-label="From → To">{{ t.from || "—" }} → {{ t.to || "—" }}</td>
                <td data-label="Km" class="num">{{ km(t.km) }}</td>
                <td data-label="Purpose">{{ t.purpose || "—" }}</td>
                <td data-label="Job">
                  <a v-if="t.jobId" :href="link(`documents/${t.jobId}/`)" style="color: #fcd34d">{{ t.jobNumber || "job" }}</a>
                  <span v-else class="muted">—</span>
                </td>
                <td data-label="Type"><span class="badge" :class="t.isBusiness === false ? 'unknown' : 'paid'">{{ t.isBusiness === false ? "Personal" : business.name }}</span></td>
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
        <h3>{{ form.id ? "Edit trip" : "New trip" }}</h3>
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Vehicle</span>
            <select v-model="form.vehicleId">
              <option v-for="v in activeVehicles" :key="v.id" :value="v.id">{{ v.name }}{{ v.plate ? ` (${v.plate})` : "" }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Trip for</span>
            <select v-model="form.isBusiness">
              <option :value="true">{{ business.name }} (business)</option>
              <option :value="false">Personal</option>
            </select>
          </label>
          <label class="input-wrapper"><span class="field-hint">Date</span><input type="date" v-model="form.date" /></label>
          <label class="input-wrapper"><span class="field-hint">Km</span><input type="number" inputmode="decimal" step="0.1" v-model.number="form.km" /></label>
          <label class="input-wrapper"><span class="field-hint">From</span><AddressInput v-model="form.from" placeholder="e.g. Home, or start typing an address" @pick="(p) => (fromPlace = p)" /></label>
          <label class="input-wrapper"><span class="field-hint">To</span><AddressInput v-model="form.to" placeholder="e.g. Customer, or start typing an address" @pick="(p) => (toPlace = p)" /></label>
          <div v-if="fromPlace && toPlace" class="adm-row span-all" style="gap: 8px">
            <button type="button" class="adm-btn small" :disabled="routeBusy" @click="useRoute">{{ routeBusy ? "Getting route…" : "Fill km from the driving route" }}</button>
            <span v-if="routeMsg" class="muted" style="font-size: 12px">{{ routeMsg }}</span>
          </div>
          <label class="input-wrapper span-all"><span class="field-hint">Purpose</span><input v-model="form.purpose" placeholder="e.g. Install, pick up door" /></label>
          <label class="input-wrapper" v-if="form.isBusiness">
            <span class="field-hint">Job (optional)</span>
            <select v-model="form.jobId">
              <option value="">No job (e.g. supplier run)</option>
              <option v-for="j in jobs" :key="j.id" :value="j.id">{{ j.label }}</option>
            </select>
          </label>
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
import { loadTrips, loadVehicleTrips, loadVehicleYear, loadVehicles, saveTrip, saveVehicleYear, voidTrip } from "../../../js/admin/expenses.js";
import { mileageYear } from "../../../js/admin/bookkeeping.js";
import { money, todayISO } from "../../../js/admin/money.js";
import { routeKm } from "../../../js/admin/googleMaps.js";
import AddressInput from "./AddressInput.vue";

const { business, businesses, link, access } = inject("admin");
const seesAll = computed(() => access.value.owner || access.value.all);
const now = new Date().getFullYear();
const years = [now, now - 1, now - 2];
const year = ref(now);
const trips = ref([]); // this business
const vehicleTrips = ref({}); // vehicleId -> all businesses' trips (owner)
const vehicles = ref([]);
const yearDocs = ref({});
const jobs = ref([]);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");
const form = ref(null);
// Addresses picked from Google in the trip form (not saved): both picked = offer route km.
const fromPlace = ref(null);
const toPlace = ref(null);
const routeBusy = ref(false);
const routeMsg = ref("");
async function useRoute() {
  routeBusy.value = true;
  routeMsg.value = "";
  try {
    const k = await routeKm(fromPlace.value, toPlace.value);
    form.value.km = k;
    routeMsg.value = `Driving route: ${k} km (one way). Edit the km if the trip was different.`;
  } catch (e) {
    routeMsg.value = `${/Routes API/.test(e?.message || "") ? e.message : "Route distance unavailable."} Enter the km.`;
    console.warn("Route distance failed:", e?.message || e);
  } finally {
    routeBusy.value = false;
  }
}

const km = (v) => `${Number(v || 0).toLocaleString("en-CA", { maximumFractionDigits: 1 })} km`;
const inYear = (t) => !t.voided && String(t.date).startsWith(String(year.value));
const activeVehicles = computed(() => vehicles.value.filter((v) => v.active !== false));
const vehicleName = (id) => vehicles.value.find((v) => v.id === id)?.name;
const yearTrips = computed(() => trips.value.filter(inYear));
const summaries = computed(() =>
  Object.fromEntries(
    activeVehicles.value.map((v) => {
      const list = seesAll.value ? vehicleTrips.value[v.id] || [] : trips.value.filter((t) => t.vehicleId === v.id);
      return [v.id, mileageYear(list.filter(inYear), yearDocs.value[v.id] || {})];
    })
  )
);

async function loadYears() {
  const docs = await Promise.all(activeVehicles.value.map((v) => loadVehicleYear(v.id, year.value)));
  yearDocs.value = Object.fromEntries(activeVehicles.value.map((v, i) => [v.id, { startOdometer: docs[i].startOdometer ?? "", endOdometer: docs[i].endOdometer ?? "", estimateRate: docs[i].estimateRate ?? "" }]));
}
async function load() {
  try {
    const [t, docs, vs] = await Promise.all([loadTrips(business.value.id), listDocuments(business.value), loadVehicles()]);
    trips.value = t;
    vehicles.value = vs;
    jobs.value = docs
      .filter((d) => ["INVOICE", "RECEIPT", "QUOTE"].includes(d.type) && d.status !== "void" && !d.legacy)
      .map((d) => ({ id: d.id, number: d.number, label: `${d.number} · ${d.billTo?.clientName || ""}` }));
    if (seesAll.value) {
      const all = await Promise.all(activeVehicles.value.map((v) => loadVehicleTrips(v.id)));
      vehicleTrips.value = Object.fromEntries(activeVehicles.value.map((v, i) => [v.id, all[i]]));
    }
    await loadYears();
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(year, () => loadYears().catch((e) => (error.value = e.message)));

function openForm(t) {
  fromPlace.value = null;
  toPlace.value = null;
  routeMsg.value = "";
  dlgError.value = "";
  const lastVehicle = trips.value.find((x) => x.vehicleId && activeVehicles.value.some((v) => v.id === x.vehicleId))?.vehicleId;
  form.value = t
    ? { ...t, jobId: t.jobId || "", isBusiness: t.isBusiness !== false }
    : { date: todayISO(), km: "", from: "", to: "", purpose: "", jobId: "", isBusiness: true, vehicleId: lastVehicle || activeVehicles.value[0]?.id || "" };
}

async function save() {
  busy.value = true;
  dlgError.value = "";
  try {
    const f = form.value;
    const job = f.isBusiness ? jobs.value.find((j) => j.id === f.jobId) : null;
    await saveTrip(business.value.id, { ...f, jobId: job?.id || null, jobNumber: job?.number || "", vehicleName: vehicleName(f.vehicleId) || "" });
    form.value = null;
    notice.value = "Trip saved.";
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function saveYear(v) {
  busy.value = true;
  try {
    await saveVehicleYear(v.id, year.value, yearDocs.value[v.id]);
    notice.value = `${v.name} ${year.value} readings saved.`;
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

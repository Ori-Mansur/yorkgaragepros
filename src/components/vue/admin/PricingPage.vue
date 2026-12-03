<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Pricing</h2>
          <span class="sub-brand">Supplier costs, pricing rules, job costs and lead costs (admin only, never shown to customers)</span>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>
      <p class="muted" style="margin-top: 0">
        All values here are starting values you can change. Changes apply to new quotes only; issued documents keep their prices.
      </p>

      <section class="section-group" v-if="starterCount">
        <label class="section-label">Starting price list</label>
        <p class="muted" style="margin-top: 0">
          Adds {{ starter.toAdd }} of the {{ starter.total }} standard door packages, options and openers (with supplier costs)<template
            v-if="starter.settingsMissing"
          > and the starting pricing settings below</template>. Anything already there is never overwritten.
        </p>
        <button class="adm-btn primary" :disabled="busy" @click="loadStarter">Load starting price list</button>
      </section>

      <!-- ===== Supplier price list ===== -->
      <section class="section-group">
        <label class="section-label">Supplier price list</label>
        <p class="muted" style="margin-top: 0">
          Change a cost and the screen shows the selling price it affects.
          <template v-if="features.customParts">Parts use the parts markup below. </template>
          <template v-if="features.doorPackages">Doors use the rule (cost + {{ money(pricing?.doorMarkup || 0) }}, rounded up to {{ money(pricing?.roundTo || 0) }}, minus delivery/removal); options keep their current markup.</template>
        </p>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Item</th>
                <th class="num">Cost (pre-tax)</th>
                <th>Cost updated</th>
                <th class="num">Selling price</th>
                <th class="num">By the rule</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!costRows.length"><td colspan="6" class="muted">No supplier items yet.</td></tr>
              <tr v-for="r in costRows" :key="r.p.id">
                <td data-label="Item">
                  <strong>{{ r.p.name }}</strong>
                  <div class="muted" style="font-size: 11px">{{ categoryLabel(r.p.category) }}{{ r.p.active === false ? " · inactive" : "" }}</div>
                </td>
                <td data-label="Cost (pre-tax)" class="num"><input type="number" step="0.01" min="0" v-model="drafts[r.p.id]" style="width: 100px" placeholder="—" /></td>
                <td data-label="Cost updated" class="muted" style="white-space: nowrap">{{ r.p.costUpdatedAtISO ? r.p.costUpdatedAtISO.slice(0, 10) : "—" }}</td>
                <td data-label="Selling price" class="num">{{ r.p.kind === "bySize" ? "by size" : r.p.price == null ? "—" : money(r.p.price) }}</td>
                <td data-label="By the rule" class="num">
                  <template v-if="r.suggested != null">
                    <span :style="r.suggested !== r.p.price ? 'color:#fcd34d;font-weight:700' : ''">{{ money(r.suggested) }}</span>
                  </template>
                  <span v-else class="muted">—</span>
                </td>
                <td>
                  <div class="adm-row" v-if="r.costChanged || (r.suggested != null && r.suggested !== r.p.price)">
                    <button v-if="r.suggested != null && r.suggested !== r.p.price" class="adm-btn small primary" :disabled="busy" @click="saveCost(r, true)">
                      {{ r.costChanged ? "Save cost + price" : "Use rule price" }}
                    </button>
                    <button v-if="r.costChanged" class="adm-btn small" :disabled="busy" @click="saveCost(r, false)">Save cost, keep price</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- ===== Price by door size ===== -->
      <section class="section-group" v-if="bySize.length">
        <label class="section-label">Price by door size</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Door size</th>
                <th v-for="p in bySize" :key="p.id" class="num">{{ p.name }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="size in sizes" :key="size">
                <td><strong>{{ size }}</strong></td>
                <td v-for="p in bySize" :key="p.id" class="num" :data-label="p.name">
                  <input type="number" step="0.01" min="0" v-model="sizeDrafts[p.id][size]" placeholder="—" style="width: 90px" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <button class="adm-btn primary" style="margin-top: 10px" :disabled="busy" @click="saveBySize">Save prices by size</button>
      </section>

      <!-- ===== Parts / labour / oil change rules (by feature) ===== -->
      <section class="section-group" v-if="pricing && (features.customParts || features.labour || features.oilChange)">
        <label class="section-label">Parts, labour and oil changes</label>
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Default parts markup</span>
            <div class="adm-row" style="flex-wrap: nowrap">
              <select v-model="pricing.partsMarkup.type" style="width: 90px">
                <option value="percent">%</option>
                <option value="fixed">$</option>
              </select>
              <input type="number" step="0.01" min="0" v-model="pricing.partsMarkup.value" placeholder="not set" />
            </div>
          </label>
          <label class="input-wrapper"><span class="field-hint">Round part prices up to ($)</span><input type="number" step="0.01" v-model.number="pricing.partsRoundTo" /></label>
          <label class="input-wrapper"><span class="field-hint">Labour rate per hour ($)</span><input type="number" step="0.01" min="0" v-model="pricing.labourRate" placeholder="not set" /></label>
        </div>
        <label class="section-label" style="margin-top: 20px">Oil change</label>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Oil supplier</span><input v-model="pricing.oil.supplier" placeholder="Costco" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Oil cost (before tax and eco fee)</span>
            <input type="number" step="0.01" min="0" v-model="pricing.oil.oilCost" placeholder="not set" />
          </label>
          <label class="input-wrapper"><span class="field-hint">Oil filter cost (most cars)</span><input type="number" step="0.01" min="0" v-model.number="pricing.oil.filterCost" /></label>
          <label class="input-wrapper"><span class="field-hint">Oil change markup ($)</span><input type="number" step="0.01" min="0" v-model="pricing.oil.markup" placeholder="not set" /></label>
          <label class="input-wrapper"><span class="field-hint">Round oil change price up to ($)</span><input type="number" step="0.01" v-model.number="pricing.oil.roundTo" /></label>
          <label class="input-wrapper"><span class="field-hint">Eco fee (own line)</span><input type="number" step="0.01" min="0" v-model="pricing.oil.ecoFee" placeholder="not set" /></label>
        </div>
        <p class="muted" style="font-size: 13px">
          Oil cost last updated: {{ pricing.oil.oilCostUpdatedAtISO ? pricing.oil.oilCostUpdatedAtISO.slice(0, 10) : "never" }}.
          Oil change price now: <strong>{{ oilNow == null ? "set the oil cost and markup" : money(oilNow) }}</strong> (updates on new quotes when you change the oil cost).
        </p>
      </section>

      <!-- ===== Rules ===== -->
      <section class="section-group" v-if="pricing && features.doorPackages">
        <label class="section-label">Door pricing rules</label>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Supplier</span><input v-model="pricing.supplier" /></label>
          <label class="input-wrapper"><span class="field-hint">Door markup over cost ($)</span><input type="number" v-model.number="pricing.doorMarkup" /></label>
          <label class="input-wrapper"><span class="field-hint">Round up to nearest ($)</span><input type="number" v-model.number="pricing.roundTo" /></label>
          <label class="input-wrapper"><span class="field-hint">Max door width (ft)</span><input type="number" step="0.5" v-model.number="pricing.maxDoorWidthFt" /></label>
          <label class="input-wrapper"><span class="field-hint">Minimum profit per door ($)</span><input type="number" v-model.number="pricing.profitFloorPerDoor" /></label>
          <label class="input-wrapper"><span class="field-hint">Door line text ({size} = size)</span><input v-model="pricing.doorLineTemplate" /></label>
          <label class="input-wrapper"><span class="field-hint">Delivery / removal line</span><input v-model="pricing.delivery.desc" /></label>
          <label class="input-wrapper"><span class="field-hint">Delivery / removal price ($)</span><input type="number" v-model.number="pricing.delivery.price" /></label>
        </div>
        <label class="input-wrapper" style="margin-top: 12px">
          <span class="field-hint">Included with every door at $0 (one per line)</span>
          <textarea v-model="includedText" rows="3"></textarea>
        </label>
        <p v-if="ruleMismatch.length" class="adm-msg" style="margin-top: 12px">
          {{ ruleMismatch.length }} door price(s) differ from the rule above. Use "Use rule price" in the supplier list to update them one by one, or
          <button class="adm-btn small primary" :disabled="busy" @click="recalcAllDoors">recalculate all {{ ruleMismatch.length }}</button>
        </p>
      </section>

      <!-- ===== Job + lead costs ===== -->
      <section class="section-group" v-if="pricing">
        <label class="section-label">Internal job costs</label>
        <p class="muted" style="font-size: 12px; margin-top: 0">
          Each estimate is replaced automatically on a job when you enter an actual expense for that job in the category chosen here, so it is
          never counted twice.
        </p>
        <div v-for="(j, i) in pricing.jobCosts" :key="i" class="summary-card" style="margin-bottom: 10px">
          <div class="grid-layout">
            <label class="input-wrapper"><span class="field-hint">Job cost</span><input v-model="j.label" placeholder="e.g. Trailer / delivery" /></label>
            <label class="input-wrapper"><span class="field-hint">Estimate ($)</span><input type="number" inputmode="decimal" step="0.01" v-model.number="j.amount" /></label>
            <label class="input-wrapper">
              <span class="field-hint">Per</span>
              <select v-model="j.per"><option value="door">per door</option><option value="job">per job</option></select>
            </label>
            <label class="input-wrapper">
              <span class="field-hint">Replaced by expenses in</span>
              <select :value="j.categoryCode ?? guessJobCostCode(j.label)" @change="j.categoryCode = $event.target.value">
                <option value="">(nothing: always the estimate)</option>
                <option v-for="c in categories.filter((x) => x.code)" :key="c.code" :value="c.code">{{ c.code }} {{ c.name }}</option>
              </select>
            </label>
          </div>
          <button class="remove-btn" style="margin-top: 8px" @click="pricing.jobCosts.splice(i, 1)" title="Remove">✕</button>
        </div>
        <button class="add-btn" @click="pricing.jobCosts.push({ label: '', amount: 0, per: 'job' })">+ ADD JOB COST</button>

        <label class="section-label" style="margin-top: 24px">Default lead cost per source</label>
        <div class="grid-layout">
          <label v-for="src in leadSourcesOf(business)" :key="src" class="input-wrapper">
            <span class="field-hint">{{ src }}</span>
            <input type="number" step="0.01" min="0" v-model.number="pricing.leadCosts[src]" />
          </label>
        </div>
        <button class="generate-btn" style="margin-top: 20px" :disabled="busy" @click="saveRules">SAVE PRICING SETTINGS</button>
        <p class="muted" style="font-size: 12px" v-if="pricing.updatedAtISO">Last saved {{ pricing.updatedAtISO.slice(0, 16).replace("T", " ") }} by {{ pricing.updatedByEmail }}</p>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { inject } from "vue";
import { categoryLabel, loadPresets, updatePreset, updatePresetCost, updatePresetPrice } from "../../../js/admin/presets.js";
import {
  leadSourcesOf,
  checkStarterPriceList,
  doorPriceFromCost,
  loadPricing,
  loadStarterPriceList,
  oilChangePrice,
  savePricing,
  suggestedPrice,
} from "../../../js/admin/pricing.js";
import { money, round2 } from "../../../js/admin/money.js";
import { categoriesOf, guessJobCostCode } from "../../../js/admin/bookkeeping.js";

// Current business (from the URL, resolved by AdminGate); its features decide the sections.
const { business } = inject("admin");
const bizId = computed(() => business.value.id);
const features = computed(() => business.value.features || {});
const categories = computed(() => categoriesOf(business.value));
const presets = ref([]);
const pricing = ref(null);
const drafts = ref({}); // preset id -> cost being edited (string)
const sizeDrafts = ref({}); // preset id -> { size: price }
const busy = ref(false);
const error = ref("");
const notice = ref("");

const mine = computed(() => presets.value.filter((p) => p.bizId === bizId.value));
// How much of the server-side starting price list is not loaded yet.
const starter = ref(null);
const starterCount = computed(() => (starter.value ? starter.value.toAdd + (starter.value.settingsMissing ? 1 : 0) : 0));
const toNum = (v) => (v === "" || v === null || v === undefined ? null : round2(v));

// Supplier items: door packages, and anything with a cost or in the door option/opener groups.
const costRows = computed(() =>
  mine.value
    .filter((p) => p.kind === "door" || p.cost != null || ["option", "opener", "parts"].includes(p.category))
    .map((p) => {
      const draft = toNum(drafts.value[p.id]);
      const costChanged = draft !== (p.cost ?? null);
      const basis = costChanged ? draft : p.cost;
      const suggested = p.kind === "bySize" || !pricing.value ? null : suggestedPrice(p, basis, pricing.value);
      return { p, draft, costChanged, suggested };
    })
);
const bySize = computed(() => mine.value.filter((p) => p.kind === "bySize"));
const sizes = computed(() => {
  const s = mine.value.filter((p) => p.kind === "door" && p.size).map((p) => p.size);
  bySize.value.forEach((p) => Object.keys(p.priceBySize || {}).forEach((k) => s.includes(k) || s.push(k)));
  return s;
});
const loadedOilCost = ref(null);
const blankToNull = (v) => (v === "" || v === undefined ? null : v === null ? null : Number(v));
const oilNow = computed(() => (pricing.value ? oilChangePrice({ ...pricing.value, oil: { ...pricing.value.oil, oilCost: blankToNull(pricing.value.oil.oilCost), markup: blankToNull(pricing.value.oil.markup) } }) : null));
const ruleMismatch = computed(() =>
  pricing.value ? mine.value.filter((p) => p.kind === "door" && p.cost != null && doorPriceFromCost(p.cost, pricing.value) !== p.price) : []
);
const includedText = computed({
  get: () => (pricing.value?.includedLines || []).join("\n"),
  set: (v) => (pricing.value.includedLines = v.split("\n").map((x) => x.trim()).filter(Boolean)),
});

async function load() {
  error.value = "";
  try {
    const [list, pr] = await Promise.all([loadPresets(bizId.value), loadPricing(bizId.value)]);
    presets.value = list;
    pricing.value = pr;
    loadedOilCost.value = pr.oil?.oilCost ?? null;
    starter.value = await checkStarterPriceList(bizId.value).catch(() => null);
    drafts.value = Object.fromEntries(list.map((p) => [p.id, p.cost ?? ""]));
    sizeDrafts.value = Object.fromEntries(list.filter((p) => p.kind === "bySize").map((p) => [p.id, { ...(p.priceBySize || {}) }]));
    for (const id of Object.keys(sizeDrafts.value)) for (const s of sizes.value) if (!(s in sizeDrafts.value[id])) sizeDrafts.value[id][s] = null;
  } catch (e) {
    error.value = e.message;
  }
}
onMounted(load);

async function run(fn, ok) {
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await fn();
    await load();
    notice.value = ok;
  } catch (e) {
    console.error(e);
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

function saveCost(r, usePrice) {
  const label = r.p.name;
  if (!r.costChanged && usePrice) {
    return run(() => updatePresetPrice(r.p.id, r.suggested), `${label}: price set to ${money(r.suggested)}.`);
  }
  return run(
    () => updatePresetCost(r.p.id, usePrice ? { cost: r.draft, price: r.suggested } : { cost: r.draft }),
    usePrice ? `${label}: cost ${money(r.draft)}, price ${money(r.suggested)}.` : `${label}: cost ${money(r.draft)} saved, price kept.`
  );
}

function recalcAllDoors() {
  const list = ruleMismatch.value.map((p) => ({ p, price: doorPriceFromCost(p.cost, pricing.value) }));
  const lines = list.map(({ p, price }) => `${p.name}: ${money(p.price)} -> ${money(price)}`).join("\n");
  if (!confirm(`Update these selling prices?\n\n${lines}`)) return;
  run(async () => {
    for (const { p, price } of list) await updatePresetPrice(p.id, price);
  }, `${list.length} door prices recalculated.`);
}

function saveBySize() {
  run(async () => {
    for (const p of bySize.value) {
      const priceBySize = Object.fromEntries(Object.entries(sizeDrafts.value[p.id] || {}).map(([k, v]) => [k, toNum(v)]));
      await updatePreset(p.id, { ...p, priceBySize }, p);
    }
  }, "Prices by size saved.");
}

function saveRules() {
  const pr = structuredClone(pricing.value);
  // Blank boxes = "not set yet".
  pr.partsMarkup.value = blankToNull(pr.partsMarkup.value);
  pr.labourRate = blankToNull(pr.labourRate);
  for (const k of ["oilCost", "markup", "ecoFee"]) pr.oil[k] = blankToNull(pr.oil[k]);
  if (pr.oil.oilCost !== loadedOilCost.value) pr.oil.oilCostUpdatedAtISO = new Date().toISOString();
  run(() => savePricing(bizId.value, pr), "Pricing settings saved. They apply to new quotes.");
}

function loadStarter() {
  if (!confirm(`Add ${starterCount.value} starting presets and pricing settings for ${business.value.name}?`)) return;
  let r = null;
  run(async () => {
    r = await loadStarterPriceList(bizId.value);
  }, "").then(() => {
    if (r) notice.value = `Starting price list loaded: ${r.added} presets added${r.settingsMissing ? " and pricing settings created" : ""}.`;
  });
}
</script>

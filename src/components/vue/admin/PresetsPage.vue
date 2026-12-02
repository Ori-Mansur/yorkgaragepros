<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Preset services</h2>
          <span class="sub-brand">Services and products to pick when building a quote or invoice</span>
        </div>
        <div class="doc-toggle">
          <button v-for="b in businessList" :key="b.id" :class="{ active: bizId === b.id }" @click="bizId = b.id">
            {{ b.name }}
          </button>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group">
        <div class="adm-row" style="justify-content: space-between">
          <div class="adm-row">
            <select v-model="category" style="width: auto">
              <option value="">All categories</option>
              <option v-for="c in PRESET_CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</option>
            </select>
            <input v-model="q" placeholder="Search" style="width: 220px" />
            <label class="adm-row muted" style="font-size: 13px; gap: 6px">
              <input type="checkbox" v-model="showInactive" /> Show inactive
            </label>
          </div>
          <button class="adm-btn primary" @click="openEdit(null)">+ New preset</button>
        </div>
      </section>

      <section class="section-group">
        <label class="section-label">{{ businesses[bizId]?.name }} · {{ shown.length }} presets</label>
        <div class="adm-table-wrap">
          <table class="adm-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Shown on invoice</th>
                <th>Category</th>
                <th class="num">Default price</th>
                <th>HST</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading"><td colspan="7" class="muted">Loading…</td></tr>
              <tr v-else-if="!shown.length">
                <td colspan="7" class="muted">No presets yet. Add your common jobs, parts and the after-hours rate.</td>
              </tr>
              <tr v-for="p in shown" :key="p.id" :style="p.active === false ? 'opacity:.55' : ''">
                <td>
                  <strong>{{ p.name }}</strong>
                  <span v-if="p.kind === 'door'" class="badge" style="margin-left: 6px">package</span>
                  <span v-if="p.isEmergencyRate" class="badge partially_paid" style="margin-left: 6px">after-hours</span>
                </td>
                <td class="muted">{{ p.kind === "door" ? `${p.size} garage door, installed + included items + delivery` : p.description || p.name }}</td>
                <td>{{ categoryLabel(p.category) }}</td>
                <td class="num">{{ p.kind === "bySize" ? "by size" : p.price == null ? "—" : money(p.price) }}</td>
                <td>{{ p.taxable === false ? "No" : "Yes" }}</td>
                <td>
                  <span class="badge" :class="p.active === false ? 'void' : 'paid'">{{ p.active === false ? "Inactive" : "Active" }}</span>
                </td>
                <td>
                  <div class="adm-row">
                    <button class="adm-btn small" @click="openEdit(p)">Edit</button>
                    <button class="adm-btn small" :disabled="busy" @click="toggleActive(p)">
                      {{ p.active === false ? "Activate" : "Deactivate" }}
                    </button>
                    <button class="adm-btn small danger" :disabled="busy" @click="remove(p)">Delete</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <!-- add / edit -->
    <div v-if="editing" class="adm-dialog" @click.self="editing = null">
      <div class="adm-stack">
        <h3>{{ editing.id ? "Edit preset" : "New preset" }} · {{ businesses[editing.bizId]?.name }}</h3>
        <label class="input-wrapper"><span class="field-hint">Name (for you)</span><input v-model="editing.name" placeholder="Torsion spring replacement" /></label>
        <label class="input-wrapper">
          <span class="field-hint">Description shown on the invoice (optional, the name is used if blank)</span>
          <textarea v-model="editing.description" rows="2" placeholder="Replace torsion spring(s), lubricate and adjust door"></textarea>
        </label>
        <div class="grid-layout">
          <label class="input-wrapper">
            <span class="field-hint">Type</span>
            <select v-model="editing.kind">
              <option value="item">Single line</option>
              <option value="door">Door package (door + included + delivery)</option>
              <option value="bySize">Price by door size</option>
              <option value="oilChange">Oil change (price from oil cost, Pricing screen)</option>
              <option value="labour">Labour (hours x rate)</option>
            </select>
          </label>
          <label v-if="editing.kind === 'door'" class="input-wrapper"><span class="field-hint">Door size</span><input v-model="editing.size" placeholder="9x7" /></label>
          <label v-if="editing.kind !== 'bySize'" class="input-wrapper">
            <span class="field-hint">{{ editing.kind === "door" ? "Door installed price" : "Default price" }} (blank = set on quote)</span>
            <input type="number" step="0.01" min="0" v-model="editing.price" />
          </label>
          <label class="input-wrapper"><span class="field-hint">Supplier cost (internal)</span><input type="number" step="0.01" min="0" v-model="editing.cost" /></label>
          <label class="input-wrapper"><span class="field-hint">Supplier</span><input v-model="editing.supplier" placeholder="Supplier name" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Category</span>
            <select v-model="editing.category">
              <option v-for="c in PRESET_CATEGORIES" :key="c.value" :value="c.value">{{ c.label }}</option>
            </select>
          </label>
        </div>
        <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="editing.taxable" /> Charge HST (13%)</label>
        <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="editing.isEmergencyRate" /> Emergency / after-hours rate</label>
        <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="editing.active" /> Active (shown in the invoice picker)</label>
        <p class="muted" style="font-size: 12px">
          Changes apply to new documents only. Issued documents keep their own copy.
          <template v-if="editing.kind === 'bySize'"> Prices per door size are set on the Pricing screen.</template>
          <template v-if="editing.kind === 'door'"> Included items and the delivery/removal line come from the Pricing screen.</template>
        </p>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" :disabled="busy" @click="save">Save</button>
          <button class="adm-btn" @click="editing = null">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { loadBusinesses, sortedBusinesses } from "../../../js/admin/businesses.js";
import {
  PRESET_CATEGORIES,
  categoryLabel,
  createPreset,
  deletePreset,
  loadPresets,
  presetUsage,
  setPresetActive,
  updatePreset,
} from "../../../js/admin/presets.js";
import { money } from "../../../js/admin/money.js";

const params = new URLSearchParams(window.location.search);
const businesses = ref({});
const presets = ref([]);
const bizId = ref(params.get("biz") || "ygp");
const category = ref("");
const q = ref("");
const showInactive = ref(false);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");
const editing = ref(null);

const businessList = computed(() => sortedBusinesses(businesses.value).filter((b) => b.active !== false));
const shown = computed(() => {
  const s = q.value.trim().toLowerCase();
  return presets.value.filter(
    (p) =>
      p.bizId === bizId.value &&
      (showInactive.value || p.active !== false) &&
      (!category.value || p.category === category.value) &&
      (!s || `${p.name} ${p.description}`.toLowerCase().includes(s))
  );
});

async function load() {
  try {
    presets.value = await loadPresets();
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  try {
    businesses.value = await loadBusinesses();
  } catch (e) {
    error.value = e.message;
  }
  await load();
});

watch(bizId, () => {
  notice.value = "";
  const url = new URL(window.location.href);
  url.searchParams.set("biz", bizId.value);
  window.history.replaceState(null, "", url);
});

function openEdit(p) {
  dlgError.value = "";
  editing.value = p
    ? { kind: "item", cost: null, supplier: "", ...p, price: p.price ?? "", cost: p.cost ?? "" }
    : { bizId: bizId.value, kind: "item", name: "", description: "", price: "", cost: "", supplier: "", category: category.value || "repair", taxable: true, isEmergencyRate: false, active: true };
}

async function run(fn, ok) {
  busy.value = true;
  error.value = "";
  dlgError.value = "";
  try {
    await fn();
    notice.value = ok || "";
    return true;
  } catch (e) {
    console.error(e);
    if (editing.value) dlgError.value = e.message;
    else error.value = e.message;
    return false;
  } finally {
    busy.value = false;
  }
}

async function save() {
  const p = editing.value;
  const before = presets.value.find((x) => x.id === p.id);
  const ok = await run(() => (p.id ? updatePreset(p.id, p, before) : createPreset(p)), `"${p.name}" saved.`);
  if (ok) {
    editing.value = null;
    await load();
  }
}

async function toggleActive(p) {
  const on = p.active === false;
  if (await run(() => setPresetActive(p.id, on), `"${p.name}" ${on ? "activated" : "deactivated"}.`)) await load();
}

async function remove(p) {
  let used = 0;
  try {
    used = await presetUsage(p.id);
  } catch (e) {
    console.error(e);
  }
  const msg = used
    ? `"${p.name}" is on ${used} issued document(s). They keep their own copy, but Deactivate keeps the preset on record. Delete it anyway?`
    : `Delete "${p.name}"? This cannot be undone.`;
  if (!confirm(msg)) return;
  if (await run(() => deletePreset(p.id), `"${p.name}" deleted.`)) await load();
}
</script>

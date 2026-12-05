<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Vendors</h2>
          <span class="sub-brand">{{ business.name }}: suppliers, their defaults and GST/HST numbers</span>
        </div>
        <div class="adm-row">
          <button class="adm-btn primary" @click="openForm(null)">+ Vendor</button>
          <button class="adm-btn" @click="openMerge">Merge duplicates</button>
          <button class="adm-btn" @click="findMatches">Link existing expenses</button>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group" v-if="!loading && missingStarters.length">
        <p class="muted" style="font-size: 13px; margin: 0 0 8px">
          Starter list not added yet: {{ missingStarters.map((s) => s.name).join(", ") }}. All of them can be edited afterwards.
        </p>
        <button class="adm-btn" :disabled="busy" @click="addStarters">Add starter vendors ({{ missingStarters.length }})</button>
      </section>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Search</span><input v-model="q" placeholder="Name, category, notes" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Show</span>
            <select v-model="show">
              <option value="active">Active</option>
              <option value="inactive">Inactive / merged</option>
              <option value="all">All</option>
            </select>
          </label>
        </div>
      </section>

      <!-- proposed links: shown first, nothing written until "Link selected" -->
      <section class="section-group" v-if="matches">
        <label class="section-label">Expenses that match a vendor by name ({{ matches.length }})</label>
        <p class="muted" style="font-size: 12px; margin: 0 0 8px">
          Nothing is linked yet. Exact name matches are ticked; check the partial ones. The vendor's GST/HST number is copied onto expenses that have none.
        </p>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead><tr><th></th><th>Date</th><th>Expense vendor text</th><th>Link to</th><th>Match</th><th class="num">Total</th></tr></thead>
            <tbody>
              <tr v-if="!matches.length"><td colspan="6" class="muted">No unlinked expense matches a vendor name.</td></tr>
              <tr v-for="m in matches" :key="m.expense.id">
                <td data-label="Link"><input type="checkbox" v-model="m.pick" /></td>
                <td data-label="Date" style="white-space: nowrap">{{ m.expense.date }}</td>
                <td data-label="Expense vendor text">{{ m.expense.vendor }}</td>
                <td data-label="Link to"><strong>{{ m.vendor.name }}</strong></td>
                <td data-label="Match"><span class="badge" :class="m.kind === 'exact' ? 'paid' : 'partially_paid'">{{ m.kind }}</span></td>
                <td data-label="Total" class="num">{{ money(m.expense.total) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="adm-row" style="margin-top: 8px">
          <button class="adm-btn primary" :disabled="busy || !pickedMatches.length" @click="linkPicked">Link selected ({{ pickedMatches.length }})</button>
          <button class="adm-btn" @click="matches = null">Close</button>
          <span class="muted" style="font-size: 12px">{{ unlinkedCount }} expenses have no vendor link.</span>
        </div>
      </section>

      <section class="section-group">
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr><th>Name</th><th>Category</th><th>HST</th><th>GST/HST #</th><th>Paid with</th><th class="num">{{ thisYear }} total</th><th class="num">Expenses</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-if="loading"><td colspan="8" class="muted">Loading…</td></tr>
              <tr v-else-if="!shown.length"><td colspan="8" class="muted">No vendors{{ vendors.length ? " match" : " yet" }}.</td></tr>
              <tr v-for="v in shown" :key="v.id" :style="v.active === false ? 'opacity:.55' : ''">
                <td data-label="Name">
                  <a :href="link(`vendors/${v.id}/`)" style="color: #fcd34d"><strong>{{ v.name }}</strong></a>
                  <span v-if="v.mergedInto" class="badge void" style="margin-left: 6px">merged into {{ nameOf(v.mergedInto) }}</span>
                  <span v-else-if="v.active === false" class="badge void" style="margin-left: 6px">inactive</span>
                  <div v-if="v.aliases?.length" class="muted" style="font-size: 11px">also: {{ v.aliases.join(", ") }}</div>
                </td>
                <td data-label="Category">{{ v.category || "—" }}</td>
                <td data-label="HST">{{ v.hstCharged === false ? "No HST" : "Charges HST" }}</td>
                <td data-label="GST/HST #">{{ v.hstNumber || "—" }}<span v-if="hstNumberIs9Only(v.hstNumber)" class="muted" style="font-size: 11px"> 9-digit only</span></td>
                <td data-label="Paid with">{{ v.paymentMethod || "—" }}</td>
                <td data-label="This year" class="num">{{ money(stats[v.id]?.year || 0) }}</td>
                <td data-label="Expenses" class="num">{{ stats[v.id]?.count || 0 }}</td>
                <td>
                  <div class="adm-row" v-if="!v.mergedInto">
                    <button class="adm-btn small" @click="openForm(v)">Edit</button>
                    <button v-if="v.active !== false" class="adm-btn small" :disabled="busy" @click="setActive(v, false)">Deactivate</button>
                    <button v-else class="adm-btn small" :disabled="busy" @click="setActive(v, true)">Reactivate</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="muted" style="font-size: 12px; margin: 6px 0 0">Vendors are never deleted: deactivate them, or merge a duplicate into the one to keep.</p>
      </section>
    </div>

    <!-- add / edit -->
    <div v-if="form" class="adm-dialog" @click.self="form = null">
      <div class="adm-stack">
        <h3>{{ form.id ? "Edit vendor" : "New vendor" }} · {{ business.name }}</h3>
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Name</span><input v-model="form.name" placeholder="e.g. Home Depot" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Default T2125 category</span>
            <select v-model="form.categoryCode">
              <option value="">Choose…</option>
              <option v-for="c in categories" :key="c.name" :value="c.code">{{ c.code }} · {{ c.name }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Charges HST</span>
            <select v-model="form.hstCharged">
              <option :value="true">Yes</option>
              <option :value="false">No</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Default payment method</span>
            <select v-model="form.paymentMethod">
              <option value="">—</option>
              <option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">GST/HST number</span>
            <input v-model="form.hstNumber" placeholder="As printed: 781004817 or 123456789 RT0001" autocomplete="off" />
          </label>
          <label class="input-wrapper"><span class="field-hint">Business (legal) name</span><input v-model="form.legalName" /></label>
          <label class="input-wrapper"><span class="field-hint">Website</span><input v-model="form.website" inputmode="url" /></label>
          <label class="input-wrapper"><span class="field-hint">Phone</span><input v-model="form.phone" inputmode="tel" /></label>
        </div>
        <label class="input-wrapper"><span class="field-hint">Address</span><AddressInput v-model="form.address" /></label>
        <label class="input-wrapper"><span class="field-hint">Other names on receipts (comma separated)</span><input v-model="form.aliases" placeholder="e.g. Esso, Shell" /></label>
        <label class="input-wrapper"><span class="field-hint">Notes</span><input v-model="form.notes" /></label>
        <p v-if="form.hstNumber && !validHstNumber(form.hstNumber)" class="adm-msg bad" style="font-size: 12px">GST/HST number must be 9 digits, or 9 digits + RT + 4 digits.</p>
        <p v-else-if="hstNumberIs9Only(form.hstNumber)" class="muted" style="font-size: 12px">9-digit only (no RT0001 printed): saved exactly as entered.</p>
        <p class="muted" style="font-size: 12px">No card or bank numbers here.</p>
        <label class="adm-row" style="font-size: 14px; gap: 8px"><input type="checkbox" v-model="form.active" /> Active</label>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" :disabled="busy" @click="save">Save</button>
          <button class="adm-btn" @click="form = null">Cancel</button>
        </div>
      </div>
    </div>

    <!-- merge -->
    <div v-if="merge" class="adm-dialog" @click.self="merge = null">
      <div class="adm-stack">
        <h3>Merge duplicate vendors</h3>
        <p class="muted" style="font-size: 13px">
          Every expense and recurring expense of the duplicate moves to the vendor you keep. The duplicate is kept as inactive (never deleted) and its name
          becomes another name of the kept vendor.
        </p>
        <label class="input-wrapper">
          <span class="field-hint">Duplicate (merge from)</span>
          <select v-model="merge.from">
            <option value="">Choose…</option>
            <option v-for="v in mergeable" :key="v.id" :value="v.id">{{ v.name }} ({{ stats[v.id]?.count || 0 }} expenses)</option>
          </select>
        </label>
        <label class="input-wrapper">
          <span class="field-hint">Keep (merge into)</span>
          <select v-model="merge.into">
            <option value="">Choose…</option>
            <option v-for="v in mergeable" :key="v.id" :value="v.id" :disabled="v.id === merge.from">{{ v.name }} ({{ stats[v.id]?.count || 0 }} expenses)</option>
          </select>
        </label>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" :disabled="busy || !merge.from || !merge.into || merge.from === merge.into" @click="doMerge">Merge</button>
          <button class="adm-btn" @click="merge = null">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import AddressInput from "./AddressInput.vue";
import { computed, inject, onMounted, ref } from "vue";
import { loadExpenses } from "../../../js/admin/expenses.js";
import { businessPart, categoriesOf, countsExpense, hstNumberIs9Only, validHstNumber } from "../../../js/admin/bookkeeping.js";
import { PAYMENT_METHODS, money, round2 } from "../../../js/admin/money.js";
import {
  STARTER_VENDORS,
  addStarterVendors,
  linkExpensesToVendors,
  loadVendors,
  mergeVendors,
  proposeVendorLinks,
  saveVendor,
  setVendorActive,
  vendorKey,
} from "../../../js/admin/vendors.js";

const { business, link } = inject("admin");
const params = new URLSearchParams(window.location.search);
const thisYear = String(new Date().getFullYear());
const vendors = ref([]);
const expenses = ref([]);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");
const q = ref("");
const show = ref("active");
const form = ref(null);
const merge = ref(null);
const matches = ref(null);

const categories = computed(() => categoriesOf(business.value));
const nameOf = (id) => vendors.value.find((v) => v.id === id)?.name || "another vendor";
const missingStarters = computed(() => {
  const have = new Set(vendors.value.flatMap((v) => [v.nameKey || vendorKey(v.name), ...(v.aliases || []).map(vendorKey)]));
  return STARTER_VENDORS.filter((s) => !have.has(vendorKey(s.name)));
});
const mergeable = computed(() => vendors.value.filter((v) => !v.mergedInto));
const shown = computed(() => {
  const s = q.value.trim().toLowerCase();
  return vendors.value.filter((v) => {
    const inactive = v.active === false || !!v.mergedInto;
    if (show.value === "active" && inactive) return false;
    if (show.value === "inactive" && !inactive) return false;
    return !s || [v.name, v.category, v.notes, ...(v.aliases || [])].join(" ").toLowerCase().includes(s);
  });
});
// Linked expenses per vendor: count (all years) and this year's business-part total.
const stats = computed(() => {
  const out = {};
  for (const e of expenses.value) {
    if (!e.vendorId || !countsExpense(e)) continue;
    const t = (out[e.vendorId] ||= { count: 0, year: 0 });
    t.count += 1;
    if (String(e.date).startsWith(thisYear)) t.year = round2(t.year + businessPart(e).total);
  }
  return out;
});
const unlinkedCount = computed(() => expenses.value.filter((e) => !e.vendorId && !e.voided).length);
const pickedMatches = computed(() => (matches.value || []).filter((m) => m.pick));

async function load() {
  try {
    [vendors.value, expenses.value] = await Promise.all([loadVendors(business.value.id), loadExpenses(business.value.id)]);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(async () => {
  await load();
  const edit = params.get("edit");
  if (edit) openForm(vendors.value.find((v) => v.id === edit) || null);
});

function openForm(v) {
  dlgError.value = "";
  form.value = v
    ? { ...v, hstNumber: v.hstNumber || "", aliases: (v.aliases || []).join(", "), hstCharged: v.hstCharged !== false, active: v.active !== false }
    : { name: "", categoryCode: "", hstCharged: true, paymentMethod: "", hstNumber: "", legalName: "", address: "", website: "", phone: "", notes: "", aliases: "", active: true };
}
async function save() {
  dlgError.value = "";
  busy.value = true;
  try {
    await saveVendor(business.value.id, form.value, categories.value, vendors.value);
    notice.value = `${form.value.name.trim()} saved.`;
    form.value = null;
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function setActive(v, active) {
  busy.value = true;
  try {
    await setVendorActive(v.id, active);
    notice.value = `${v.name} ${active ? "reactivated" : "deactivated"}.`;
    await load();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
async function addStarters() {
  busy.value = true;
  try {
    const n = await addStarterVendors(business.value.id, categories.value, vendors.value);
    notice.value = `${n} starter vendors added. Edit any of them to add GST/HST numbers and payment methods.`;
    await load();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
function openMerge() {
  dlgError.value = "";
  merge.value = { from: "", into: "" };
}
async function doMerge() {
  const from = nameOf(merge.value.from);
  const into = nameOf(merge.value.into);
  if (!confirm(`Merge ${from} into ${into}? ${from}'s expenses move to ${into}; ${from} is kept as inactive.`)) return;
  dlgError.value = "";
  busy.value = true;
  try {
    const r = await mergeVendors(business.value.id, merge.value.from, merge.value.into);
    notice.value = `${from} merged into ${into}: ${r.moved} expenses and ${r.recurring} recurring expenses moved.`;
    merge.value = null;
    await load();
  } catch (e) {
    dlgError.value = e.message;
  } finally {
    busy.value = false;
  }
}
function findMatches() {
  matches.value = proposeVendorLinks(expenses.value, vendors.value).map((m) => ({ ...m, pick: m.kind === "exact" }));
}
async function linkPicked() {
  const picked = pickedMatches.value;
  if (!confirm(`Link ${picked.length} expenses to their vendors?`)) return;
  busy.value = true;
  try {
    await linkExpensesToVendors(picked.map((m) => ({ expenseId: m.expense.id, vendor: m.vendor, hadNumber: !!m.expense.vendorHstNumber })));
    notice.value = `${picked.length} expenses linked to vendors.`;
    matches.value = null;
    await load();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

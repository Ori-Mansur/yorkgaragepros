<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Customers</h2>
          <span class="sub-brand">{{ business.name }} customers (contact details are shared across businesses)</span>
        </div>
        <div class="adm-row">
          <a v-if="access.owner || access.all" class="adm-btn" :href="link('customers/import/')">Build from documents</a>
          <button class="adm-btn primary" @click="newOpen = !newOpen">+ Customer</button>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="dupCount" class="adm-msg">{{ dupCount }} possible duplicate pair(s): customers sharing a phone, email or address. Open a customer to review and merge.</p>

      <section v-if="newOpen" class="section-group summary-card">
        <div class="grid-layout">
          <label class="input-wrapper span-all"><span class="field-hint">Name</span><input v-model="draft.clientName" /></label>
          <label class="input-wrapper span-all"><span class="field-hint">Address (with postal code)</span><AddressInput v-model="draft.address" need-postal @pick="(p) => (draft.postalCode = p ? p.postalCode : '')" /></label>
          <label class="input-wrapper"><span class="field-hint">Phone</span><input v-model="draft.phone" /></label>
          <label class="input-wrapper"><span class="field-hint">Email</span><input v-model="draft.email" /></label>
        </div>
        <p v-if="draftMatches.length" class="adm-msg" style="margin-top: 12px">
          Already a customer?
          <a v-for="m in draftMatches" :key="m.customer.id" :href="link(`customers/${m.customer.id}/`)" style="margin-right: 10px; color: #fcd34d">
            {{ m.customer.clientName }} (same {{ m.reasons.join(", ") }})
          </a>
        </p>
        <button class="adm-btn primary" style="margin-top: 12px" :disabled="busy" @click="create">Add customer</button>
      </section>

      <section class="section-group">
        <div class="grid-layout">
          <label class="input-wrapper"><span class="field-hint">Search</span><input v-model="q" placeholder="Name, phone, email, address, postal code, lead ID" /></label>
          <label class="input-wrapper">
            <span class="field-hint">Review</span>
            <select v-model="reviewFilter">
              <option value="">Any</option>
              <option value="none">No review yet</option>
              <option value="requested">Requested, not left</option>
              <option value="left">Review left</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Email consent</span>
            <select v-model="consentFilter">
              <option value="">Any</option>
              <option value="valid">Valid (implied or express)</option>
              <option value="none">None / expired / unsubscribed</option>
            </select>
          </label>
          <label class="input-wrapper">
            <span class="field-hint">Lead source</span>
            <select v-model="sourceFilter">
              <option value="">Any</option>
              <option v-for="s in sources" :key="s" :value="s">{{ s }}</option>
              <option value="__none">Not set</option>
            </select>
          </label>
        </div>
      </section>

      <section class="section-group">
        <label class="section-label">{{ shown.length }} customer(s)</label>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone / email</th>
                <th>Postal</th>
                <th>Lead</th>
                <th class="num">Documents</th>
                <th>Review</th>
                <th>Consent</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading"><td colspan="7" class="muted">Loading…</td></tr>
              <tr v-else-if="!shown.length"><td colspan="7" class="muted">No customers{{ list.length ? " match" : " yet" }}.</td></tr>
              <tr v-for="c in shown" :key="c.id" class="click" @click="open(c.id)">
                <td data-label="Name"><strong>{{ c.clientName || "—" }}</strong></td>
                <td data-label="Phone / email">{{ c.phone }}<div class="muted" style="font-size: 11px">{{ c.email }}</div></td>
                <td data-label="Postal">{{ c.postalCode }}</td>
                <td data-label="Lead">{{ c.link.leadSource || "—" }}<div v-if="c.link.leadPlatformId" class="muted" style="font-size: 11px">#{{ c.link.leadPlatformId }}</div></td>
                <td data-label="Documents" class="num">{{ (c.link.docIds || []).length }}</td>
                <td data-label="Review">
                  <span v-if="c.link.review?.left" class="badge paid">{{ c.link.review.platform || "Left" }}</span>
                  <span v-else-if="c.link.review?.requested" class="badge partially_paid">Requested</span>
                  <span v-else class="badge unknown">None</span>
                </td>
                <td data-label="Consent"><span class="badge" :class="consentOf(c).valid ? 'paid' : 'unknown'">{{ consentOf(c).label }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import AddressInput from "./AddressInput.vue";
import { computed, inject, onMounted, reactive, ref } from "vue";
import { createCustomer, effectiveConsent, findMatches, loadBusinessCustomers, matchReasons } from "../../../js/admin/customers.js";
import { leadSourcesOf } from "../../../js/admin/pricing.js";

// Current business (from the URL, resolved by AdminGate).
const { business, link, access } = inject("admin");
const list = ref([]);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const q = ref("");
const reviewFilter = ref("");
const consentFilter = ref("");
const sourceFilter = ref("");
const newOpen = ref(false);
const draft = reactive({ clientName: "", address: "", phone: "", email: "" });

const sources = computed(() => leadSourcesOf(business.value));
const consentOf = (c) => effectiveConsent(c.link);
const draftMatches = computed(() => (draft.phone || draft.email || draft.address ? findMatches(list.value, draft) : []));
const dupCount = computed(() => {
  let n = 0;
  const l = list.value;
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) if (matchReasons(l[i], l[j]).length) n++;
  return n;
});

const shown = computed(() => {
  const s = q.value.trim().toLowerCase();
  const digits = s.replace(/\D/g, "");
  return list.value.filter((c) => {
    const r = c.link.review || {};
    if (reviewFilter.value === "none" && (r.left || r.requested)) return false;
    if (reviewFilter.value === "requested" && !(r.requested && !r.left)) return false;
    if (reviewFilter.value === "left" && !r.left) return false;
    if (consentFilter.value === "valid" && !consentOf(c).valid) return false;
    if (consentFilter.value === "none" && consentOf(c).valid) return false;
    if (sourceFilter.value === "__none" && c.link.leadSource) return false;
    if (sourceFilter.value && sourceFilter.value !== "__none" && c.link.leadSource !== sourceFilter.value) return false;
    if (!s) return true;
    const hay = [c.clientName, c.email, c.address, c.postalCode, c.link.leadPlatformId].join(" ").toLowerCase();
    return hay.includes(s) || (digits.length >= 3 && String(c.phoneKey || c.phone || "").replace(/\D/g, "").includes(digits));
  });
});

const open = (id) => (window.location.href = link(`customers/${id}/`));

async function load() {
  try {
    list.value = await loadBusinessCustomers(business.value.id);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function create() {
  if (!draft.clientName.trim()) return (error.value = "Name is required.");
  if (draftMatches.value.length && !confirm("A customer with the same phone, email or address exists. Add a new one anyway?")) return;
  busy.value = true;
  try {
    const id = await createCustomer(draft, business.value.id);
    window.location.href = link(`customers/${id}/`);
  } catch (e) {
    error.value = e.message;
    busy.value = false;
  }
}
</script>

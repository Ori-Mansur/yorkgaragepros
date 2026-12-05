<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <p><a :href="link('customers/')" class="muted">← All {{ business.name }} customers</a></p>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>
      <p v-if="loading" class="muted">Loading…</p>

      <template v-if="c">
        <header class="header">
          <div class="brand">
            <h2>{{ c.clientName || "Customer" }}</h2>
            <span class="sub-brand">{{ c.phone }} {{ c.email ? `· ${c.email}` : "" }}</span>
          </div>
          <div class="adm-row">
            <a class="adm-btn" :href="link(`documents/new/?type=QUOTE&customer=${c.id}`)">+ Quote</a>
            <a class="adm-btn primary" :href="link(`documents/new/?type=INVOICE&customer=${c.id}`)">+ Invoice</a>
          </div>
        </header>
        <p v-if="c.mergedInto" class="adm-msg">This customer was merged into <a :href="link(`customers/${c.mergedInto}/`)" style="color: inherit"><strong>another record</strong></a>. It is kept for history.</p>

        <!-- shared contact details -->
        <section class="section-group">
          <label class="section-label">Contact details (shared by all businesses)</label>
          <div class="grid-layout">
            <label class="input-wrapper span-all"><span class="field-hint">Name</span><input v-model="contact.clientName" /></label>
            <label class="input-wrapper span-all"><span class="field-hint">Address (with postal code)</span><AddressInput v-model="contact.address" need-postal @pick="(p) => (contact.postalCode = p ? p.postalCode : '')" /></label>
            <label class="input-wrapper"><span class="field-hint">Phone</span><input v-model="contact.phone" /></label>
            <label class="input-wrapper"><span class="field-hint">Email</span><input v-model="contact.email" /></label>
          </div>
          <label class="input-wrapper" style="margin-top: 12px"><span class="field-hint">Notes</span><textarea v-model="notes" rows="3"></textarea></label>
          <button class="adm-btn" style="margin-top: 10px" :disabled="busy" @click="saveContact">Save contact details</button>
        </section>

        <!-- this business -->
        <section class="section-group" v-if="mine">
          <label class="section-label">{{ business.name }}: lead, review, consent</label>
          <div class="grid-layout">
            <label class="input-wrapper">
              <span class="field-hint">Lead source</span>
              <select v-model="mine.leadSource">
                <option value="">Not set</option>
                <option v-for="s in sources" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <label class="input-wrapper"><span class="field-hint">Platform job / lead ID</span><input v-model="mine.leadPlatformId" placeholder="e.g. HomeStars lead #" /></label>
            <label class="input-wrapper"><span class="field-hint">Link to the lead</span><input v-model="mine.leadUrl" placeholder="https://" /></label>
            <label class="input-wrapper"><span class="field-hint">Lead cost</span><input type="number" step="0.01" min="0" v-model.number="mine.leadCost" /></label>
          </div>

          <label class="section-label" style="margin-top: 20px">Review</label>
          <div class="grid-layout">
            <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="mine.review.requested" /> Review requested</label>
            <label class="input-wrapper"><span class="field-hint">Requested on</span><input type="date" v-model="mine.review.requestedAt" :disabled="!mine.review.requested" /></label>
            <label class="input-wrapper">
              <span class="field-hint">Requested by</span>
              <select v-model="mine.review.requestedVia" :disabled="!mine.review.requested">
                <option value="">—</option>
                <option v-for="ch in REVIEW_CHANNELS" :key="ch" :value="ch">{{ ch }}</option>
              </select>
            </label>
            <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="mine.review.left" /> Review left</label>
            <label class="input-wrapper">
              <span class="field-hint">Platform</span>
              <select v-model="mine.review.platform" :disabled="!mine.review.left">
                <option value="">—</option>
                <option v-for="p in REVIEW_PLATFORMS" :key="p" :value="p">{{ p }}</option>
              </select>
            </label>
            <label class="input-wrapper"><span class="field-hint">Left on</span><input type="date" v-model="mine.review.leftAt" :disabled="!mine.review.left" /></label>
          </div>

          <label class="section-label" style="margin-top: 20px">Marketing email consent (CASL)</label>
          <div class="grid-layout">
            <label class="input-wrapper">
              <span class="field-hint">Consent</span>
              <select v-model="mine.consent.type">
                <option v-for="t in CONSENT_TYPES" :key="t.value" :value="t.value">{{ t.label }}</option>
              </select>
            </label>
            <template v-if="mine.consent.type === 'express'">
              <label class="input-wrapper"><span class="field-hint">Given on</span><input type="date" v-model="mine.consent.expressAt" /></label>
              <label class="input-wrapper"><span class="field-hint">How given</span><input v-model="mine.consent.expressHow" placeholder="e.g. ticked box on quote form" /></label>
            </template>
            <label v-if="mine.consent.type === 'unsubscribed'" class="input-wrapper"><span class="field-hint">Unsubscribed on</span><input type="date" v-model="mine.consent.unsubscribedAt" /></label>
            <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="mine.smsOptIn" /> OK to text (SMS opt-in)</label>
          </div>
          <p class="muted" style="font-size: 13px">
            Status: <strong>{{ consent.label }}</strong>. Last purchase: {{ mine.lastPurchaseDate || "none" }}
            <template v-if="consent.expires">; implied consent {{ consent.status === "expired" ? "expired" : "expires" }} {{ consent.expires }} (2 years after the last purchase)</template>.
            Invoices and receipts never need consent; marketing email will only go to valid consent.
          </p>
          <button class="adm-btn primary" :disabled="busy" @click="saveMine">Save {{ business.name }} details</button>
        </section>

        <!-- history by business -->
        <section class="section-group" v-for="g in c.groups" :key="g.business.id">
          <label class="section-label">
            {{ g.business.name }} · {{ g.docs.length }} document(s)<template v-if="g.owing > 0"> · balance owing {{ money(g.owing) }}</template>
          </label>
          <p v-if="!g.docs.length" class="muted">No documents yet.</p>
          <div class="adm-table-wrap" v-else>
            <table class="adm-table cards">
              <thead><tr><th>Number</th><th>Type</th><th>Date</th><th class="num">Total</th><th class="num">Balance</th><th>Status</th></tr></thead>
              <tbody>
                <tr v-for="d in g.docs" :key="d.id" class="click" @click="go(g.business, d.id)">
                  <td data-label="Number"><strong>{{ d.number }}</strong></td>
                  <td data-label="Type">{{ DOC_TYPES[d.type] || d.type }}</td>
                  <td data-label="Date">{{ d.issueDate }}</td>
                  <td data-label="Total" class="num">{{ d.totalsEstimated ? "≈ " : "" }}{{ money(d.total) }}</td>
                  <td data-label="Balance" class="num">{{ d.type === "INVOICE" ? money(d.balance) : "" }}</td>
                  <td data-label="Status"><span class="badge" :class="d.status">{{ STATUS_LABELS[d.status] || d.status }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- duplicates -->
        <section class="section-group" v-if="dups.length">
          <label class="section-label">Possible duplicates</label>
          <div v-for="m in dups" :key="m.customer.id" class="adm-row" style="padding: 6px 0">
            <a :href="link(`customers/${m.customer.id}/`)" style="color: #fcd34d">{{ m.customer.clientName }}</a>
            <span class="muted" style="font-size: 12px">same {{ m.reasons.join(", ") }} · {{ m.customer.phone }} {{ m.customer.email }}</span>
            <button class="adm-btn small" :disabled="busy" @click="merge(m.customer)">Merge into this customer</button>
          </div>
          <p class="muted" style="font-size: 12px">Merging moves the other record's documents here. The other record is kept, marked as merged; nothing is deleted.</p>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import AddressInput from "./AddressInput.vue";
import { computed, inject, onMounted, reactive, ref } from "vue";
import {
  CONSENT_TYPES,
  REVIEW_CHANNELS,
  REVIEW_PLATFORMS,
  effectiveConsent,
  findMatches,
  getCustomerFull,
  loadBusinessCustomers,
  mergeCustomers,
  saveCustomerContact,
  saveCustomerLink,
} from "../../../js/admin/customers.js";
import { leadSourcesOf } from "../../../js/admin/pricing.js";
import { slugOf } from "../../../js/admin/businesses.js";
import { DOC_TYPES, STATUS_LABELS, money } from "../../../js/admin/money.js";

const props = defineProps({ id: { type: String, required: true } });
const { business, businesses, link } = inject("admin");

const c = ref(null);
const contact = reactive({ clientName: "", address: "", phone: "", email: "" });
const notes = ref("");
const mine = ref(null);
const dups = ref([]);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");

const sources = computed(() => leadSourcesOf(business.value));
const consent = computed(() => effectiveConsent(mine.value));
const go = (b, docId) => (window.location.href = `/admin/${slugOf(b)}/documents/${docId}/`);

async function load() {
  error.value = "";
  try {
    const full = await getCustomerFull(props.id, businesses.value);
    if (!full) throw new Error("Customer not found, or you do not have access to it.");
    c.value = full;
    Object.assign(contact, { clientName: full.clientName || "", address: full.address || "", phone: full.phone || "", email: full.email || "" });
    notes.value = full.notes || "";
    const g = full.groups.find((x) => x.business.id === business.value.id);
    const l = g?.link || {};
    mine.value = {
      leadSource: l.leadSource || "",
      leadPlatformId: l.leadPlatformId || "",
      leadUrl: l.leadUrl || "",
      leadCost: l.leadCost || 0,
      review: { requested: false, requestedAt: "", requestedVia: "", left: false, platform: "", leftAt: "", ...(l.review || {}) },
      consent: { type: "none", expressAt: "", expressHow: "", unsubscribedAt: "", ...(l.consent || {}) },
      smsOptIn: !!l.smsOptIn,
      lastPurchaseDate: l.lastPurchaseDate || null,
    };
    const others = await loadBusinessCustomers(business.value.id);
    dups.value = findMatches(others, full, full.id);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function run(fn, ok) {
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await fn();
    notice.value = ok;
    await load();
  } catch (e) {
    console.error(e);
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

const saveContact = () => run(() => saveCustomerContact(c.value.id, contact, notes.value), "Contact details saved (shared by all businesses).");

function saveMine() {
  const m = mine.value;
  const data = {
    leadSource: m.leadSource,
    leadPlatformId: String(m.leadPlatformId || "").trim(),
    leadUrl: String(m.leadUrl || "").trim(),
    leadCost: Number(m.leadCost) || 0,
    review: m.review,
    consent: { ...m.consent, unsubscribedAt: m.consent.type === "unsubscribed" ? m.consent.unsubscribedAt || new Date().toISOString().slice(0, 10) : m.consent.unsubscribedAt },
    smsOptIn: m.smsOptIn,
    ...(m.smsOptIn ? { smsOptInAtISO: new Date().toISOString() } : {}),
  };
  run(() => saveCustomerLink(c.value.id, business.value.id, data), `${business.value.name} details saved.`);
}

function merge(other) {
  if (!confirm(`Merge ${other.clientName} into ${c.value.clientName}?\n\nTheir documents move here; their record is kept, marked as merged. Nothing is deleted.`)) return;
  run(() => mergeCustomers(c.value.id, other.id), `${other.clientName} merged into ${c.value.clientName}.`);
}
</script>

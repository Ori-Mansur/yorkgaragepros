<template>
  <div class="admin-gate">
    <div v-if="state === 'loading'" class="gate-card">
      <p class="muted">Checking sign-in…</p>
    </div>

    <div v-else-if="state === 'signedOut'" class="gate-card">
      <h2>Admin</h2>
      <p class="muted">Sign in to continue</p>
      <button class="gate-btn" @click="signIn">Sign in with Google</button>
      <p v-if="error" class="gate-error">{{ error }}</p>
    </div>

    <div v-else-if="state === 'notAdmin'" class="gate-card">
      <h2>No access</h2>
      <p class="muted">{{ user?.email }} is not an admin.</p>
      <button class="gate-btn" @click="signOut">Sign out</button>
    </div>

    <div v-else-if="!ready" class="gate-card">
      <p class="muted">{{ loadError || "Loading…" }}</p>
    </div>

    <template v-else>
      <!-- Current business always visible: name + accent colour -->
      <nav class="admin-bar" :style="{ borderBottom: `3px solid ${accent}` }">
        <span class="admin-brand" :style="{ color: accent }">{{ business ? business.name : globalTitle }}</span>
        <select v-if="switchable.length" class="biz-switch" :value="business ? slugOf(business) : ''" @change="switchTo($event.target.value)">
          <option v-if="!business" value="" disabled>Switch business…</option>
          <option v-for="b in switchable" :key="b.id" :value="slugOf(b)">{{ b.name }}</option>
        </select>
        <template v-if="business && allowed">
          <a :href="link('documents/')">Documents</a>
          <a :href="link('documents/new/')">+ New</a>
          <a :href="link('customers/')">Customers</a>
          <a :href="link('expenses/')">Expenses</a>
          <a :href="link('mileage/')">Mileage</a>
          <details class="more-menu">
            <summary>More ▾</summary>
            <div class="more-list">
              <a :href="link('vendors/')">Vendors</a>
              <a :href="link('recurring/')">Recurring expenses</a>
              <a :href="link('warranty/')">Warranty</a>
              <a :href="link('subcontractors/')">Subcontractors</a>
              <a :href="link('partners/')">Partners</a>
              <a :href="link('reports/leads/')">Lead sources</a>
              <a :href="link('presets/')">Presets</a>
              <a :href="link('pricing/')">Pricing</a>
              <a :href="link('numbering/')">Numbering</a>
            </div>
          </details>
        </template>
        <span class="spacer"></span>
        <a v-if="access.owner" href="/admin/overview/">Overview</a>
        <a v-if="access.owner" href="/admin/overview/export/">Export</a>
        <a v-if="access.owner" href="/admin/settings/">Settings</a>
        <span class="admin-user">{{ user?.email }}</span>
        <button class="link-btn" @click="signOut">Sign out</button>
      </nav>

      <!-- Not allowed: stay signed in, explain, offer the businesses they can open -->
      <div v-if="!allowed" class="gate-card">
        <h2>No access</h2>
        <p class="muted" v-if="ownerOnly">This page is for the owner only.</p>
        <p class="muted" v-else>{{ user?.email }} cannot open “{{ biz }}”.</p>
        <p v-if="switchable.length" class="muted">Open: <a v-for="b in switchable" :key="b.id" :href="`/admin/${slugOf(b)}/documents/`" style="margin-right: 10px; color: #f59e0b">{{ b.name }}</a></p>
      </div>
      <template v-else>
        <p v-if="business && business.active === false" class="adm-msg" style="margin: 12px 16px 0">{{ business.name }} is inactive (hidden from the switcher).</p>
        <slot />
      </template>
    </template>
  </div>
</template>

<script setup>
// Wraps every admin screen. The screen (slot) is only created after an admin
// has signed in and is allowed on this page, so screens never query Firestore
// without access. The current business comes from the URL (/admin/{slug}/...)
// and is resolved from business records, never from code; screens receive it
// with inject("admin").
import { computed, provide, ref, watch } from "vue";
import { useAdminAuth } from "../../../js/adminAuth.js";
import { businessBySlug, loadBusinesses, rememberBusiness, slugOf, sortedBusinesses } from "../../../js/admin/businesses.js";

const props = defineProps({
  biz: { type: String, default: "" }, // business slug from the URL (business pages)
  ownerOnly: { type: Boolean, default: false }, // global owner pages (settings, overview)
  globalTitle: { type: String, default: "Admin" },
});

const { state, user, error, access, canBiz, signIn, signOut } = useAdminAuth();

const businesses = ref({});
const ready = ref(false);
const loadError = ref("");

watch(
  state,
  async (s) => {
    if (s !== "admin") return;
    // This browser belongs to an admin: customer links opened here are not
    // counted as customer views (read by src/js/docLink.js).
    try {
      localStorage.setItem("docLinkAdminDevice", "1");
    } catch {}
    try {
      businesses.value = await loadBusinesses({ fresh: true });
      ready.value = true;
    } catch (e) {
      loadError.value = e.message;
    }
  },
  { immediate: true }
);

const business = computed(() => (props.biz ? businessBySlug(businesses.value, props.biz) : null));
const allowed = computed(() => {
  if (props.ownerOnly) return access.value.owner;
  if (props.biz) return !!business.value && canBiz(business.value.id);
  return true;
});
const switchable = computed(() => sortedBusinesses(businesses.value).filter((b) => b.active !== false && canBiz(b.id)));
const accent = computed(() => business.value?.colorPrimary || "#f59e0b");

watch([business, allowed], ([b, ok]) => ok && b && rememberBusiness(slugOf(b)), { immediate: true });

const link = (path) => `/admin/${slugOf(business.value)}/${path}`;

/** Same section in the other business (documents list if it was a single document). */
function switchTo(slug) {
  const m = window.location.pathname.match(/^\/admin\/[^/]+\/(presets|pricing|numbering|documents\/new)\/?/);
  window.location.href = business.value && m ? `/admin/${slug}/${m[1]}/` : `/admin/${slug}/documents/`;
}

provide("admin", { business, businesses, access, link });
</script>

<style scoped>
.gate-card {
  max-width: 360px;
  margin: 15vh auto;
  padding: 32px;
  text-align: center;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  box-shadow: 0 4px 20px rgba(15, 23, 42, 0.06);
}
.gate-card h2 {
  margin: 0 0 4px;
  color: #1e293b;
}
.muted {
  color: #64748b;
  margin: 0 0 20px;
}
.gate-btn {
  width: 100%;
  padding: 12px;
  border: 0;
  border-radius: 8px;
  background: #1e293b;
  color: #f59e0b;
  font-weight: 700;
  cursor: pointer;
}
.gate-error {
  color: #b91c1c;
  font-size: 0.85rem;
  margin-top: 12px;
}
.admin-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 10px 16px;
  background: #1e293b;
  color: #e2e8f0;
  font-size: 0.9rem;
  flex-wrap: wrap;
}
.admin-bar a {
  color: #e2e8f0;
  text-decoration: none;
}
.admin-bar a:hover {
  color: #f59e0b;
}
.admin-brand {
  font-weight: 800;
  color: #f59e0b;
}
.spacer {
  flex: 1;
}
.admin-user {
  color: #94a3b8;
}
.biz-switch {
  width: auto;
  padding: 4px 8px;
  background: #0f172a;
  color: #e2e8f0;
  border: 1px solid #334155;
  border-radius: 6px;
  font-size: 13px;
}
.link-btn {
  background: none;
  border: 0;
  color: #e2e8f0;
  cursor: pointer;
  text-decoration: underline;
}
</style>

<style>
/* Shared admin styles (not scoped): the invoice creator's styles, moved here
   unchanged from InvoiceCreator.vue, followed by a few additions. */
.invoice-container {
  padding: 20px;
  background: #0f172a;
  min-height: 100vh;
  display: flex;
  justify-content: center;
  box-sizing: border-box;
}

.invoice-generator {
  background: #1e293b;
  width: 100%;
  max-width: 850px;
  padding: 40px;
  border-radius: 16px;
  border: 1px solid #334155;
  box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.3);
  color: #f8fafc;
  font-family: "Inter", system-ui, -apple-system, sans-serif;
  box-sizing: border-box;
}

.header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  margin-bottom: 40px;
  border-bottom: 1px solid #334155;
  padding-bottom: 30px;
}

.brand h2 {
  color: #f59e0b;
  margin: 0;
  font-size: 28px;
  font-weight: 800;
  letter-spacing: -1px;
}

.sub-brand {
  font-size: 11px;
  text-transform: uppercase;
  color: #94a3b8;
  letter-spacing: 2px;
  font-weight: 600;
}

.doc-toggle {
  display: flex;
  background: #0f172a;
  padding: 4px;
  border-radius: 12px;
}

.doc-toggle button {
  padding: 10px 20px;
  border: none;
  background: transparent;
  color: #64748b;
  font-weight: 700;
  font-size: 12px;
  cursor: pointer;
  border-radius: 8px;
  transition: all 0.2s;
}

.doc-toggle button.active {
  background: #f59e0b;
  color: #0f172a;
}

.section-group {
  margin-bottom: 35px;
}

.section-label {
  display: block;
  font-size: 12px;
  font-weight: 800;
  color: #94a3b8;
  text-transform: uppercase;
  margin-bottom: 15px;
  letter-spacing: 0.5px;
}

.field-hint {
  font-size: 9px;
  color: #64748b;
  font-weight: 700;
  margin-bottom: 4px;
  display: block;
}

.grid-layout {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 15px;
}

.span-all {
  grid-column: 1 / -1;
}

input,
select,
textarea {
  background: #0f172a;
  border: 1px solid #334155;
  color: white;
  padding: 12px 16px;
  border-radius: 8px;
  font-size: 14px;
  width: 100%;
  box-sizing: border-box;
  transition: border-color 0.2s;
}

/* NEW NOTES STYLE */
.notes-textarea {
  min-height: 80px;
  resize: vertical;
  font-family: inherit;
}

input:focus,
textarea:focus {
  outline: none;
  border-color: #f59e0b;
}

.item-row {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
  align-items: center;
}

.item-desc {
  flex: 3;
}
.item-qty {
  flex: 0.5;
  text-align: center;
}
.item-price {
  flex: 1;
}

.remove-btn {
  background: rgba(239, 68, 68, 0.1);
  color: #ef4444;
  border: none;
  width: 35px;
  height: 42px;
  border-radius: 8px;
  cursor: pointer;
  text-align: center;
}

.add-btn {
  background: transparent;
  border: 1px dashed #475569;
  color: #f59e0b;
  font-weight: 700;
  padding: 10px;
  width: 100%;
  border-radius: 8px;
  cursor: pointer;
  font-size: 12px;
  margin-top: 5px;
}

.promo-box {
  background: rgba(15, 23, 42, 0.4);
  padding: 20px;
  border-radius: 12px;
  border: 1px dashed #334155;
  margin-bottom: 35px;
}

.promo-grid {
  display: grid;
  grid-template-columns: 2fr 1.5fr;
  gap: 15px;
}

.promo-inputs {
  display: flex;
  gap: 8px;
}

.promo-inputs select {
  width: 70px;
}

.summary-footer {
  border-top: 2px solid #334155;
  padding-top: 30px;
}

.summary-card {
  margin-left: auto;
  max-width: 300px;
  margin-bottom: 25px;
}

.summary-row {
  display: flex;
  justify-content: space-between;
  margin-bottom: 10px;
  color: #94a3b8;
  font-weight: 500;
}

.total-row {
  border-top: 1px solid #334155;
  padding-top: 15px;
  color: white;
}

.total-amount {
  color: #22c55e;
  font-size: 24px;
  font-weight: 900;
}

.tax-row {
  align-items: center;
}

.tax-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  color: #94a3b8;
  font-weight: 500;
}

.tax-toggle input[type="checkbox"] {
  width: 16px;
  height: 16px;
  accent-color: #f59e0b;
  cursor: pointer;
}

.deposit-amount {
  color: #60a5fa;
}

.generate-btn {
  text-align: center;
  width: 100%;
  background: #f59e0b;
  color: #0f172a;
  border: none;
  padding: 18px;
  font-size: 15px;
  font-weight: 800;
  border-radius: 12px;
  cursor: pointer;
  box-shadow: 0 10px 15px -3px rgba(245, 158, 11, 0.3);
  transition: transform 0.1s;
}

.generate-btn:active {
  transform: scale(0.99);
}

@media (max-width: 600px) {
  .invoice-generator {
    padding: 20px;
  }
  .item-row {
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
    background: #0f172a;
    padding: 10px;
    border-radius: 8px;
  }
  .remove-btn {
    width: 100%;
    height: 30px;
  }
  .promo-grid {
    grid-template-columns: 1fr;
  }
}
/* Ensure the custom element is visible */
gmpx-place-autocomplete-element {
  display: block;
  width: 100%;
  min-height: 40px; /* Force visibility */
  margin-top: 4px;
}

/* Styling the actual input inside Google's Shadow DOM */
gmpx-place-autocomplete-element::part(input) {
  width: 100%;
  padding: 10px 12px;
  font-size: 14px;
  border: 1px solid #e2e8f0; /* Slate-200 */
  border-radius: 8px;
  outline: none;
  transition: all 0.2s ease;
}

/* Hover/Focus states for the internal input */
gmpx-place-autocomplete-element::part(input):focus {
  border-color: #f59e0b; /* Amber-500 */
  box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.2);
}

/* Phase 2 additions */
.banner {
  background: rgba(245, 158, 11, 0.1);
  border: 1px solid rgba(245, 158, 11, 0.4);
  color: #fde68a;
  padding: 12px 16px;
  border-radius: 8px;
  font-size: 14px;
  margin: 0 0 20px;
}
.banner.bad {
  background: rgba(239, 68, 68, 0.1);
  border-color: rgba(239, 68, 68, 0.5);
  color: #fecaca;
}
.hint {
  color: #94a3b8;
  font-size: 12px;
  margin: 8px 0 0;
}
.taxable-toggle {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #94a3b8;
  font-size: 12px;
  white-space: nowrap;
}
.taxable-toggle input {
  width: auto;
}
select:disabled,
input:disabled {
  opacity: 0.7;
}
.generate-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

/* ---- Additions for the other admin screens (things the invoice creator has no style for) ---- */
.invoice-generator.wide { max-width: 1100px; }
.item-cost { flex: 0.8; }
.item-row.missing .item-price { border-color: #ef4444; }
.input-wrapper { display: flex; flex-direction: column; gap: 6px; }
input[type="checkbox"] { width: auto; }
.section-group .section-label { display: block; }
.adm-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.adm-stack > * + * { margin-top: 12px; }
.muted { color: #94a3b8; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.adm-btn { display: inline-block; background: #334155; color: #f8fafc; border-radius: 8px; padding: 10px 14px; font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none; }
.adm-btn:hover { background: #475569; }
.adm-btn.primary { background: #f59e0b; color: #0f172a; }
.adm-btn.primary:hover { background: #fbbf24; }
.adm-btn.danger { background: rgba(239, 68, 68, 0.15); color: #fca5a5; }
.adm-btn.small { padding: 6px 10px; font-size: 12px; }
.adm-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.adm-table-wrap { overflow-x: auto; }
.adm-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.adm-table th { text-align: left; color: #94a3b8; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; padding: 8px 10px; border-bottom: 1px solid #334155; white-space: nowrap; }
.adm-table td { padding: 10px; border-bottom: 1px solid #263244; vertical-align: top; }
.adm-table tr.click { cursor: pointer; }
.adm-table tr.click:hover td { background: #243146; }
.adm-table input { width: auto; padding: 6px 10px; }
.badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; background: #334155; color: #e2e8f0; }
.badge.paid, .badge.accepted, .badge.converted { background: rgba(34, 197, 94, 0.15); color: #86efac; }
.badge.partially_paid, .badge.open { background: rgba(245, 158, 11, 0.15); color: #fcd34d; }
.badge.unpaid { background: rgba(59, 130, 246, 0.15); color: #93c5fd; }
.badge.void, .badge.declined { background: rgba(239, 68, 68, 0.15); color: #fca5a5; }
.badge.legacy, .badge.unknown { background: transparent; border: 1px solid #475569; color: #94a3b8; }
.adm-msg { padding: 12px 16px; border-radius: 8px; font-size: 14px; margin: 0 0 16px; background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.4); color: #fde68a; }
.adm-msg.bad { background: rgba(239, 68, 68, 0.1); border-color: rgba(239, 68, 68, 0.5); color: #fecaca; }
.adm-msg.good { background: rgba(34, 197, 94, 0.1); border-color: rgba(34, 197, 94, 0.4); color: #bbf7d0; }
.adm-kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; font-size: 14px; margin: 0; }
.adm-kv dt { color: #94a3b8; }
.adm-kv dd { margin: 0; }
.adm-dialog { position: fixed; inset: 0; background: rgba(2, 6, 23, 0.7); display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 50; }
.adm-dialog > div { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; width: 100%; max-width: 520px; max-height: 90vh; overflow-y: auto; color: #f8fafc; }
.adm-dialog h3 { margin: 0 0 14px; color: #f59e0b; }
.invoice-generator a { color: inherit; }
/* "More" menu in the admin bar */
.more-menu { position: relative; }
.more-menu summary { cursor: pointer; list-style: none; color: #e2e8f0; }
.more-menu summary::-webkit-details-marker { display: none; }
.more-list { position: absolute; top: 28px; left: 0; z-index: 60; display: flex; flex-direction: column; min-width: 190px; background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 6px; box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4); }
.more-list a { padding: 10px 12px; border-radius: 6px; color: #e2e8f0; text-decoration: none; }
.more-list a:hover { background: #334155; }

/* ---- Phones: no sideways scrolling, tappable buttons, tables become cards ---- */
@media (max-width: 640px) {
  .invoice-container { padding: 8px; }
  .invoice-generator,
  .invoice-generator.wide { padding: 16px 14px; border-radius: 12px; }
  .header { margin-bottom: 20px; padding-bottom: 16px; }
  .brand h2 { font-size: 22px; }
  .adm-btn { min-height: 44px; padding: 12px 14px; font-size: 14px; }
  .adm-btn.small { min-height: 40px; padding: 10px 12px; }
  .doc-toggle button,
  .add-btn,
  .generate-btn { min-height: 44px; }
  .remove-btn { min-width: 44px; min-height: 44px; }
  .adm-table input:not([type="checkbox"]),
  .adm-table select { min-height: 40px; }
  input, select, textarea { font-size: 16px; } /* stops iPhones zooming in */
  input[type="checkbox"] { width: 22px; height: 22px; }
  .admin-bar { gap: 12px; padding: 10px 12px; font-size: 14px; }
  .admin-user { display: none; }
  .admin-bar a, .more-menu summary { padding: 6px 0; }
  .more-list { right: auto; left: 0; }
  .adm-dialog { align-items: flex-end; padding: 0; }
  .adm-dialog > div { max-height: 92vh; border-radius: 16px 16px 0 0; padding: 18px 16px 24px; }
  .adm-table.cards thead { display: none; }
  .adm-table.cards,
  .adm-table.cards tbody,
  .adm-table.cards tr,
  .adm-table.cards td { display: block; width: 100%; box-sizing: border-box; }
  .adm-table.cards tr { border: 1px solid #334155; border-radius: 10px; margin-bottom: 10px; padding: 6px 12px; background: #0f172a; }
  .adm-table.cards td { border: 0; padding: 7px 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; text-align: right; white-space: normal; }
  .adm-table.cards td[data-label]::before { content: attr(data-label); color: #94a3b8; font-size: 12px; text-align: left; flex-shrink: 0; max-width: 45%; }
  .adm-table.cards td:not([data-label]) { justify-content: flex-start; text-align: left; }
  .adm-table.cards td input:not([type="checkbox"]) { max-width: 55%; }
  .adm-table-wrap { overflow-x: visible; }
}
</style>

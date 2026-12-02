<template>
  <div class="admin-gate">
    <div v-if="state === 'loading'" class="gate-card">
      <p class="muted">Checking sign-in…</p>
    </div>

    <div v-else-if="state === 'signedOut'" class="gate-card">
      <h2>York Garage Pros</h2>
      <p class="muted">Admin sign-in</p>
      <button class="gate-btn" @click="signIn">Sign in with Google</button>
      <p v-if="error" class="gate-error">{{ error }}</p>
    </div>

    <div v-else-if="state === 'notAdmin'" class="gate-card">
      <h2>No access</h2>
      <p class="muted">{{ user?.email }} is not an admin.</p>
      <button class="gate-btn" @click="signOut">Sign out</button>
    </div>

    <template v-else>
      <nav class="admin-bar">
        <span class="admin-brand">YGP Admin</span>
        <a href="/admin/dashboard/">Documents</a>
        <a href="/admin/documents/new/">+ New</a>
        <a href="/admin/presets/">Presets</a>
        <a href="/admin/pricing/">Pricing</a>
        <a href="/admin/settings/">Settings</a>
        <span class="spacer"></span>
        <span class="admin-user">{{ user?.email }}</span>
        <button class="link-btn" @click="signOut">Sign out</button>
      </nav>
      <slot />
    </template>
  </div>
</template>

<script setup>
// Wrap every admin screen in this component. The slot (the screen itself) is
// only created after an admin has signed in, so screens never query Firestore
// while signed out.
import { useAdminAuth } from "../../../js/adminAuth.js";

const { state, user, error, signIn, signOut } = useAdminAuth();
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
@media (max-width: 600px) {
  .invoice-container { padding: 12px; }
}
</style>

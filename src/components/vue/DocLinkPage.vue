<template>
  <div class="dl" :style="themeVars">
    <div v-if="loading" class="dl-center"><p class="dl-muted">Loading…</p></div>

    <div v-else-if="state === 'error'" class="dl-center">
      <div class="dl-card">
        <h1 class="dl-h1">{{ errorTitle }}</h1>
        <p class="dl-muted">{{ errorText }}</p>
        <button v-if="retryable" class="dl-btn" @click="load">Try again</button>
      </div>
    </div>

    <div v-else-if="state === 'voided'" class="dl-center">
      <div class="dl-card"><h1 class="dl-h1">This document was voided</h1></div>
    </div>

    <template v-else>
      <!-- business band, like the top of the PDF -->
      <header class="dl-band">
        <div class="dl-band-in">
          <img v-if="biz.logoUrl" :src="biz.logoUrl" alt="" class="dl-logo" />
          <div class="dl-biz">
            <div class="dl-biz-name">{{ biz.name }}</div>
            <div class="dl-biz-line">{{ [biz.website, biz.phone].filter(Boolean).join(" · ") }}</div>
          </div>
          <div class="dl-band-title">{{ bandTitle }}</div>
        </div>
      </header>

      <main class="dl-main">
        <div class="dl-heading">
          <h1 class="dl-h1">{{ doc.title }} {{ doc.number }}</h1>
          <span class="dl-badge" :class="statusClass">{{ statusText }}</span>
        </div>
        <p class="dl-muted dl-dates">
          {{ fmtDate(doc.issueDate) }}
          <template v-if="doc.type === 'INVOICE' && doc.dueDate"> · due {{ fmtDate(doc.dueDate) }}</template>
          <template v-if="doc.type === 'QUOTE' && doc.validUntil"> · valid until {{ fmtDate(doc.validUntil) }}</template>
        </p>
        <p v-if="data.replacedFrom" class="dl-note">This {{ titleLower }} replaces {{ data.replacedFrom }}, which is no longer valid.</p>

        <!-- locked: totals, payments and balance only -->
        <template v-if="state === 'locked'">
          <section class="dl-card">
            <div class="dl-totals">
              <div v-for="r in totalRows" :key="r.label" class="dl-trow" :class="{ strong: r.strong }">
                <span>{{ r.label }}</span><span>{{ r.value }}</span>
              </div>
            </div>
            <div v-if="balanceBox" class="dl-balance" :class="balanceBox.cls">
              <span>{{ balanceBox.label }}</span><span>{{ balanceBox.value }}</span>
            </div>
            <div v-if="data.payments.length" class="dl-payments">
              <h2 class="dl-h2">{{ doc.type === "QUOTE" ? "Deposits received" : "Payments" }}</h2>
              <div v-for="p in data.payments" :key="p.receiptNumber" class="dl-prow">
                <span>{{ fmtDate(p.date) }} · {{ methodLabel(p.method) }}</span><span>{{ money(p.amount) }}</span>
              </div>
            </div>
          </section>

          <section class="dl-card">
            <template v-if="data.canUnlock">
              <h2 class="dl-h2">See the full {{ titleLower }}</h2>
              <p class="dl-muted">For your privacy, enter the postal code of the address on this {{ titleLower }}.</p>
              <form class="dl-unlock" @submit.prevent="doUnlock">
                <input
                  v-model="postal"
                  name="postal"
                  autocomplete="postal-code"
                  autocapitalize="characters"
                  spellcheck="false"
                  maxlength="10"
                  placeholder="A1A 1A1"
                  aria-label="Postal code"
                />
                <button class="dl-btn primary" :disabled="busy || !postal.trim()">{{ busy ? "Checking…" : "View" }}</button>
              </form>
              <p v-if="unlockMsg" class="dl-error">{{ unlockMsg }}</p>
            </template>
            <p v-else class="dl-muted">
              To see the full {{ titleLower }}, contact {{ biz.name }}<template v-if="biz.phone">
                at <a :href="`tel:${biz.phone}`">{{ biz.phone }}</a></template
              >.
            </p>
          </section>
        </template>

        <!-- unlocked: the whole document -->
        <template v-else>
          <section class="dl-actions">
            <button class="dl-btn primary" :disabled="busy" @click="downloadPdf">{{ pdfBusy ? "Preparing PDF…" : "Download PDF" }}</button>
            <button v-if="data.contact.email" class="dl-btn" :disabled="busy" @click="sendMe('emailMe')">
              Email it to me<small>{{ data.contact.email }}</small>
            </button>
            <button v-if="data.contact.phone" class="dl-btn" :disabled="busy" @click="sendMe('textMe')">
              Text it to me<small>{{ data.contact.phone }}</small>
            </button>
          </section>
          <p v-if="actionMsg" class="dl-note" :class="{ 'dl-error': actionBad }">{{ actionMsg }}</p>

          <article class="dl-card dl-sheet">
            <div class="dl-blocks">
              <div>
                <h3 class="dl-h3">{{ doc.type === "RECEIPT" ? "Customer" : doc.type === "QUOTE" ? "Proposal for" : "Bill to" }}</h3>
                <p class="dl-strong">{{ doc.billTo.clientName || "Customer" }}</p>
                <p v-for="l in [doc.billTo.address, doc.billTo.phone, doc.billTo.email].filter(Boolean)" :key="l" class="dl-muted dl-line">{{ l }}</p>
              </div>
              <div>
                <h3 class="dl-h3">Details</h3>
                <p v-for="r in infoRows" :key="r" class="dl-muted dl-line">{{ r }}</p>
              </div>
            </div>

            <div class="dl-items">
              <div class="dl-items-head"><span>Description</span><span>Qty</span><span>Price</span><span>Total</span></div>
              <div v-for="(i, n) in doc.items" :key="n" class="dl-item">
                <span class="dl-desc">{{ i.desc }}<template v-if="!i.taxable"> *</template></span>
                <span class="dl-qty">{{ i.qty }}</span>
                <span class="dl-price"><em>{{ i.qty }} × </em>{{ money(i.price) }}</span>
                <span class="dl-line-total">{{ money(i.qty * i.price) }}</span>
              </div>
              <p v-if="doc.items.some((i) => !i.taxable)" class="dl-small">* not subject to HST</p>
            </div>

            <div class="dl-totals">
              <div v-for="r in totalRows" :key="r.label" class="dl-trow" :class="{ strong: r.strong }">
                <span>{{ r.label }}</span><span>{{ r.value }}</span>
              </div>
            </div>
            <div v-if="paymentLines.length" class="dl-payments">
              <h3 class="dl-h3">{{ doc.type === "QUOTE" ? "Deposits received" : "Payments" }}</h3>
              <div v-for="p in paymentLines" :key="p.key" class="dl-prow">
                <span>{{ p.label }}<small>{{ ` · ${p.number}` }}</small></span><span>{{ money(p.amount) }}</span>
              </div>
            </div>
            <div v-if="balanceBox" class="dl-balance" :class="balanceBox.cls">
              <span>{{ balanceBox.label }}</span><span>{{ balanceBox.value }}</span>
            </div>

            <div v-if="doc.type === 'QUOTE' && doc.quoteKind === 'estimate'" class="dl-notes">
              <h3 class="dl-h3">Estimate</h3>
              <p>This is an estimate. The final price may change once sizes and site conditions are confirmed.</p>
            </div>
            <div v-if="doc.type === 'CREDIT_NOTE' && doc.creditReason" class="dl-notes">
              <h3 class="dl-h3">Reason for credit</h3>
              <p>{{ doc.creditReason }}</p>
            </div>
            <div v-if="doc.notes" class="dl-notes">
              <h3 class="dl-h3">Notes &amp; remarks</h3>
              <p>{{ doc.notes }}</p>
            </div>
          </article>

          <section v-if="data.review.google || data.review.homestars" class="dl-card dl-review">
            <h2 class="dl-h2">How did we do?</h2>
            <p class="dl-muted">If you're happy with the work, a quick review helps a small business a lot. Thank you!</p>
            <div class="dl-review-links">
              <a v-if="data.review.google" class="dl-btn primary" :href="data.review.google" target="_blank" rel="noopener" @click="clickTrack('google_review')">
                ★ Leave a Google review
              </a>
              <a v-if="data.review.homestars" class="dl-btn dl-homestars" :href="data.review.homestars" target="_blank" rel="noopener" @click="clickTrack('homestars')">
                <span class="dl-hs-badge">HomeStars</span> See our reviews
              </a>
            </div>
          </section>

          <section v-if="data.activity.length" class="dl-card">
            <h2 class="dl-h2">History</h2>
            <ol class="dl-timeline">
              <li v-for="(a, n) in data.activity" :key="n">
                <span class="dl-when">{{ fmtWhen(a.atISO) }}</span><span>{{ a.text }}</span>
              </li>
            </ol>
          </section>
        </template>
      </main>

      <footer class="dl-foot">
        <p>{{ biz.legalName || biz.name }}<template v-if="biz.hstNumber"> · HST # {{ biz.hstNumber }}</template></p>
        <p v-if="biz.address">{{ biz.address }}</p>
        <p>
          <a v-if="biz.phone" :href="`tel:${biz.phone}`">{{ biz.phone }}</a>
          <template v-if="biz.phone && biz.email"> · </template>
          <a v-if="biz.email" :href="`mailto:${biz.email}`">{{ biz.email }}</a>
        </p>
      </footer>
    </template>
  </div>
</template>

<script setup>
// Customer page for one document: /d/{token}. Everything comes from the
// docLink Cloud Function; nothing here reads the database directly.
import { computed, onMounted, ref } from "vue";
import { callDocLink, rememberUnlock, savedUnlock, track } from "../../js/docLink.js";
import { STATUS_LABELS, methodLabel, money, round2 } from "../../js/admin/money.js";

const props = defineProps({ token: { type: String, required: true } });

const loading = ref(true);
const busy = ref(false);
const pdfBusy = ref(false);
const state = ref(""); // error | voided | locked | unlocked
const data = ref(null);
const errorTitle = ref("");
const errorText = ref("");
const retryable = ref(false);
const postal = ref("");
const unlockMsg = ref("");
const actionMsg = ref("");
const actionBad = ref(false);

const biz = computed(() => data.value?.business || {});
const doc = computed(() => data.value?.doc || {});
const titleLower = computed(() => String(doc.value.title || "document").toLowerCase());
const bandTitle = computed(() => (doc.value.type === "CREDIT_NOTE" ? "CREDIT NOTE" : String(doc.value.title || "").toUpperCase()));
const themeVars = computed(() => ({
  "--accent": /^#[0-9a-f]{6}$/i.test(biz.value.colorPrimary || "") ? biz.value.colorPrimary : "#f59e0b",
  "--dark": /^#[0-9a-f]{6}$/i.test(biz.value.colorDark || "") ? biz.value.colorDark : "#1e293b",
}));

const statusText = computed(() => STATUS_LABELS[doc.value.status] || doc.value.status || "");
const statusClass = computed(() => {
  const s = doc.value.status;
  return s === "paid" || s === "accepted" || s === "converted" ? "good" : s === "unpaid" ? "due" : s === "partially_paid" ? "part" : "";
});

const fmtDate = (iso) => {
  if (!iso) return "";
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  return isNaN(d) ? iso : d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
};
const fmtWhen = (iso) => {
  if (!iso) return "";
  if (String(iso).length <= 10) return fmtDate(iso);
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString("en-CA", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};

const isEstimate = computed(() => doc.value.type === "QUOTE" && doc.value.quoteKind === "estimate");
const totalRows = computed(() => {
  const d = doc.value;
  if (!d.type) return [];
  const rows = [{ label: "Subtotal", value: money(d.subtotal) }];
  if (d.discount > 0) rows.push({ label: `Discount${d.promoLabel ? ` (${d.promoLabel})` : ""}`, value: `-${money(d.discount)}` });
  rows.push({ label: `HST (${round2((d.hstRate ?? 0.13) * 100)}%)`, value: money(d.hst) });
  const totalLabel =
    d.type === "RECEIPT" ? "Total paid" : d.type === "QUOTE" ? (isEstimate.value ? "Estimated total" : "Quoted total") : d.type === "CREDIT_NOTE" ? "Total credit" : "Invoice total";
  rows.push({ label: totalLabel, value: money(d.total), strong: true });
  if ((d.type === "QUOTE" || d.type === "INVOICE") && d.depositPct > 0) {
    rows.push({ label: `Deposit requested (${d.depositPct}%)`, value: money(round2((d.total * d.depositPct) / 100)) });
  }
  if (d.type === "INVOICE" && d.amountPaid > 0) rows.push({ label: "Paid to date", value: `-${money(d.amountPaid)}` });
  if (d.type === "QUOTE" && d.amountPaid > 0) rows.push({ label: "Deposits received", value: money(d.amountPaid) });
  if (d.type === "INVOICE" && d.creditTotal > 0) rows.push({ label: "Credit notes", value: `-${money(d.creditTotal)}` });
  return rows;
});
const balanceBox = computed(() => {
  const d = doc.value;
  if (d.type !== "INVOICE") return null;
  if (d.balance < -0.004) return { label: "Credit owing to you", value: money(-d.balance), cls: "credit" };
  if (d.balance <= 0.004) return { label: "Paid in full", value: money(0), cls: "paid" };
  return { label: "Balance due", value: money(d.balance), cls: "" };
});
const paymentLines = computed(() => [
  ...(data.value?.payments || []).map((p) => ({ key: `p${p.receiptNumber}`, label: `${fmtDate(p.date)} · ${methodLabel(p.method)}`, number: p.receiptNumber, amount: p.amount })),
  ...(data.value?.creditNotes || []).map((c) => ({ key: `c${c.number}`, label: `${fmtDate(c.issueDate)} · Credit note`, number: c.number, amount: c.total })),
]);
const infoRows = computed(() => {
  const d = doc.value;
  const rows = [`${d.title} #: ${d.number}`, `Date: ${fmtDate(d.issueDate)}`];
  if (d.type === "INVOICE" && d.dueDate) rows.push(`Due: ${fmtDate(d.dueDate)}`);
  if (d.type === "QUOTE" && d.validUntil) rows.push(`Valid until: ${fmtDate(d.validUntil)}`);
  if (d.convertedFromNumber) rows.push(`From quote ${d.convertedFromNumber}`);
  if (d.replacesNumber) rows.push(`Replaces ${d.replacesNumber}`);
  if (d.revisesNumber) rows.push(`Credit for invoice ${d.revisesNumber}`);
  if (d.vehicle?.description) rows.push(`Vehicle: ${d.vehicle.description}`);
  if (d.vehicle?.vin) rows.push(`VIN: ${d.vehicle.vin}`);
  if (d.vehicle?.odometer) rows.push(`Odometer: ${d.vehicle.odometer} km`);
  if (d.type === "RECEIPT" && d.paymentMethod) rows.push(`Paid via ${methodLabel(d.paymentMethod)}`);
  return rows;
});

function show(r) {
  data.value = r;
  state.value = r.state;
  if (r.state === "locked" || r.state === "unlocked") document.title = `${r.doc.title} ${r.doc.number} · ${r.business.name}`;
  else if (r.state === "voided") document.title = "Voided document";
}

function fail(title, text, canRetry = false) {
  state.value = "error";
  errorTitle.value = title;
  errorText.value = text;
  retryable.value = canRetry;
}

async function load() {
  loading.value = true;
  try {
    const r = await callDocLink("view", props.token, { unlock: savedUnlock(props.token) });
    if (r.status === 404) return fail("Link not found", "This link is not valid. Check the link in your message, or contact the business that sent it.");
    if (r.status !== 200) return fail("Something went wrong", "Please try again in a minute.", true);
    if (r.unlockExpired) rememberUnlock(props.token, "");
    show(r);
  } catch {
    fail("Can't connect", "Check your internet connection and try again.", true);
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function doUnlock() {
  busy.value = true;
  unlockMsg.value = "";
  try {
    const r = await callDocLink("unlock", props.token, { postal: postal.value });
    if (r.status === 200 && r.state === "unlocked") {
      rememberUnlock(props.token, r.unlock);
      show(r);
    } else if (r.state === "voided") {
      show(r);
    } else if (r.error === "wrong_postal") {
      unlockMsg.value = `That postal code doesn't match the one on file.${r.triesLeft > 0 ? ` ${r.triesLeft} ${r.triesLeft === 1 ? "try" : "tries"} left this hour.` : ""}`;
    } else if (r.error === "too_many") {
      unlockMsg.value = `Too many tries. Please try again in ${r.retryMinutes} minute${r.retryMinutes === 1 ? "" : "s"}, or contact ${biz.value.name}.`;
    } else {
      unlockMsg.value = "Something went wrong. Please try again.";
    }
  } catch {
    unlockMsg.value = "Can't connect. Check your internet connection and try again.";
  } finally {
    busy.value = false;
  }
}

async function downloadPdf() {
  busy.value = pdfBusy.value = true;
  actionMsg.value = "";
  try {
    // Same PDF as the business sends, built here from the current document.
    const { buildDocumentPdf } = await import("../../js/admin/pdf.js");
    const pdf = await buildDocumentPdf({ business: biz.value, d: doc.value, payments: data.value.payments, creditNotes: data.value.creditNotes });
    pdf.save(`${doc.value.number}.pdf`);
    track(props.token, "pdf");
  } catch {
    actionBad.value = true;
    actionMsg.value = "The PDF could not be made on this device. Try \"Email it to me\" instead.";
  } finally {
    busy.value = pdfBusy.value = false;
  }
}

async function sendMe(action) {
  busy.value = true;
  actionMsg.value = "";
  actionBad.value = false;
  try {
    const r = await callDocLink(action, props.token, { unlock: savedUnlock(props.token) || data.value.unlock });
    if (r.status === 200) {
      actionMsg.value = action === "emailMe" ? `Sent to ${r.to}. It can take a minute to arrive.` : `Sent by text to ${r.to}.`;
      return;
    }
    actionBad.value = true;
    if (r.error === "locked") {
      rememberUnlock(props.token, "");
      return load();
    }
    actionMsg.value =
      {
        too_many_sends: "You've asked for this a few times today. Please try again tomorrow.",
        no_email: "There's no email address on file.",
        no_phone: "There's no mobile number on file.",
        no_sender: `Email isn't set up yet. Please contact ${biz.value.name}.`,
        send_failed: "The text didn't go through. Please try again later.",
      }[r.error] || "Something went wrong. Please try again.";
  } catch {
    actionBad.value = true;
    actionMsg.value = "Can't connect. Check your internet connection and try again.";
  } finally {
    busy.value = false;
  }
}

const clickTrack = (event) => track(props.token, event);
</script>

<style scoped>
.dl {
  --paper: #ffffff;
  --ink: #0f172a;
  --muted: #64748b;
  --line: #e2e8f0;
  min-height: 100vh;
  background: #f1f5f9;
  color: var(--ink);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 16px;
  line-height: 1.45;
  overflow-x: hidden;
}
.dl-center {
  display: flex;
  min-height: 70vh;
  align-items: center;
  justify-content: center;
  padding: 16px;
  text-align: center;
}
.dl-band {
  background: var(--dark);
  border-bottom: 5px solid var(--accent);
  color: #fff;
}
.dl-band-in {
  max-width: 760px;
  margin: 0 auto;
  padding: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
}
.dl-logo {
  width: 52px;
  height: 52px;
  object-fit: contain;
  background: #dcdcdc;
  border-radius: 8px;
  padding: 2px;
  flex: none;
}
.dl-biz {
  min-width: 0;
  flex: 1;
}
.dl-biz-name {
  color: var(--accent);
  font-weight: 800;
  font-size: 18px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  overflow-wrap: anywhere;
}
.dl-biz-line {
  color: #cbd5e1;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.dl-band-title {
  font-weight: 800;
  font-size: 15px;
  letter-spacing: 0.06em;
  flex: none;
}
.dl-main {
  max-width: 760px;
  margin: 0 auto;
  padding: 16px 12px 8px;
}
.dl-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.dl-h1 {
  font-size: 22px;
  font-weight: 800;
  margin: 0;
}
.dl-h2 {
  font-size: 17px;
  font-weight: 700;
  margin: 0 0 6px;
}
.dl-h3 {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--dark);
  margin: 0 0 4px;
}
.dl-dates {
  margin: 2px 0 12px;
}
.dl-muted {
  color: var(--muted);
}
.dl-small {
  color: var(--muted);
  font-size: 12px;
  margin: 6px 0 0;
}
.dl-strong {
  font-weight: 700;
  margin: 0;
}
.dl-line {
  margin: 0;
  overflow-wrap: anywhere;
}
.dl-card {
  background: var(--paper);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}
.dl-center .dl-card {
  max-width: 420px;
}
.dl-note {
  background: #fff7ed;
  border-left: 4px solid var(--accent);
  border-radius: 6px;
  padding: 10px 12px;
  margin: 0 0 12px;
  font-size: 14px;
}
.dl-note.dl-error,
.dl-error {
  color: #b91c1c;
}
.dl-note.dl-error {
  background: #fef2f2;
  border-color: #b91c1c;
}
.dl-badge {
  font-size: 12px;
  font-weight: 700;
  padding: 3px 10px;
  border-radius: 999px;
  background: #e2e8f0;
  color: #334155;
}
.dl-badge.good {
  background: #dcfce7;
  color: #166534;
}
.dl-badge.due {
  background: #fee2e2;
  color: #991b1b;
}
.dl-badge.part {
  background: #fef3c7;
  color: #92400e;
}
.dl-totals {
  margin-top: 4px;
}
.dl-trow,
.dl-prow {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 5px 0;
  font-size: 15px;
}
.dl-trow > span:last-child,
.dl-prow > span:last-child {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.dl-trow.strong {
  font-weight: 800;
  border-top: 1px solid var(--line);
  margin-top: 4px;
  padding-top: 8px;
}
.dl-prow small {
  color: var(--muted);
}
.dl-balance {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--dark);
  color: var(--accent);
  font-weight: 800;
  font-size: 17px;
}
.dl-balance.paid {
  background: #166534;
  color: #fff;
}
.dl-payments {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}
.dl-unlock {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.dl-unlock input {
  flex: 1;
  min-width: 0;
  min-height: 48px;
  font-size: 18px;
  padding: 0 12px;
  border: 2px solid var(--line);
  border-radius: 10px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--ink);
  background: #fff;
}
.dl-unlock input:focus {
  outline: none;
  border-color: var(--accent);
}
.dl-btn {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 48px;
  padding: 8px 16px;
  border-radius: 10px;
  border: 2px solid var(--dark);
  background: #fff;
  color: var(--dark);
  font-weight: 700;
  font-size: 15px;
  text-decoration: none;
  cursor: pointer;
  text-align: center;
}
.dl-btn small {
  font-weight: 400;
  font-size: 12px;
  color: var(--muted);
}
.dl-btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--dark);
}
.dl-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.dl-actions {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
  margin-bottom: 12px;
}
.dl-blocks {
  display: grid;
  grid-template-columns: 1fr;
  gap: 14px;
  margin-bottom: 16px;
}
.dl-items {
  border-top: 2px solid var(--dark);
  margin-bottom: 8px;
}
.dl-items-head {
  display: none;
}
.dl-item {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
  font-size: 15px;
}
.dl-desc {
  grid-column: 1 / -1;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.dl-qty,
.dl-price {
  color: var(--muted);
  font-size: 14px;
}
.dl-qty {
  display: none;
}
.dl-price em {
  font-style: normal;
}
.dl-line-total {
  text-align: right;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dl-notes {
  margin-top: 16px;
}
.dl-notes p {
  margin: 0;
  white-space: pre-wrap;
  color: #334155;
  font-size: 14px;
}
.dl-review-links {
  display: grid;
  gap: 8px;
  margin-top: 10px;
}
.dl-homestars {
  flex-direction: row;
  gap: 8px;
}
.dl-hs-badge {
  background: #2a2a6e;
  color: #fff;
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 13px;
}
.dl-timeline {
  list-style: none;
  margin: 0;
  padding: 0;
}
.dl-timeline li {
  display: grid;
  grid-template-columns: 1fr;
  padding: 6px 0 6px 14px;
  border-left: 3px solid var(--accent);
  margin-left: 4px;
  font-size: 14px;
}
.dl-when {
  color: var(--muted);
  font-size: 12px;
}
.dl-foot {
  max-width: 760px;
  margin: 0 auto;
  padding: 8px 16px 32px;
  text-align: center;
  font-size: 12px;
  color: var(--muted);
}
.dl-foot p {
  margin: 2px 0;
  overflow-wrap: anywhere;
}
.dl-foot a,
.dl-card a:not(.dl-btn) {
  color: var(--dark);
  font-weight: 600;
}

/* Wider screens: side-by-side blocks and a real item table, like the PDF. */
@media (min-width: 600px) {
  .dl-main {
    padding: 24px 16px 8px;
  }
  .dl-card {
    padding: 22px;
  }
  .dl-actions {
    grid-template-columns: repeat(3, 1fr);
  }
  .dl-blocks {
    grid-template-columns: 1fr 1fr;
  }
  .dl-items-head,
  .dl-item {
    display: grid;
    grid-template-columns: 1fr 50px 100px 100px;
    gap: 12px;
    align-items: baseline;
  }
  .dl-items-head {
    background: var(--dark);
    color: #fff;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    padding: 8px 10px;
  }
  .dl-items-head span:not(:first-child) {
    text-align: right;
  }
  .dl-item {
    padding: 10px;
  }
  .dl-desc {
    grid-column: auto;
    font-weight: 500;
  }
  .dl-qty {
    display: block;
    text-align: right;
  }
  .dl-price em {
    display: none;
  }
  .dl-price {
    text-align: right;
  }
  .dl-totals,
  .dl-payments,
  .dl-balance {
    margin-left: auto;
    max-width: 340px;
  }
  .dl-review-links {
    grid-template-columns: 1fr 1fr;
  }
}
</style>

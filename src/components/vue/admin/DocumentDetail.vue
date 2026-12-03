<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <p><a :href="link('documents/')" class="muted">← All {{ business?.name }} documents</a></p>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>
      <p v-if="loading" class="muted">Loading…</p>

      <template v-if="d">
        <header class="header">
          <div class="brand">
            <h2>{{ title }} {{ d.number }}</h2>
            <div class="adm-row">
              <span class="badge" :class="d.status">{{ STATUS_LABELS[d.status] || d.status }}</span>
              <span v-if="d.legacy" class="badge legacy">old record (read-only until data cleanup)</span>
              <span class="muted">{{ business?.name }} · {{ d.issueDate }}</span>
            </div>
          </div>
          <div class="adm-row">
            <button class="adm-btn" @click="viewPdf(false)" :disabled="busy">View PDF</button>
            <button class="adm-btn" @click="viewPdf(true)" :disabled="busy">Download</button>
            <button class="adm-btn primary" @click="openEmail(null)" :disabled="busy || d.legacy">Email</button>
          </div>
        </header>

        <!-- links between documents -->
        <p v-if="links.length" class="adm-msg">
          <span v-for="(l, i) in links" :key="i"
            >{{ i ? " · " : "" }}{{ l.label }} <a :href="link(`documents/${l.id}/`)" style="color: inherit"><strong>{{ l.number }}</strong></a></span
          >
        </p>
        <p v-if="d.status === 'void' && d.voidReason" class="adm-msg bad">Void: {{ d.voidReason }}</p>
        <p v-if="d.totalsEstimated" class="adm-msg">
          Old record: it saved only its line items, so the totals here are recalculated (13% HST assumed) and its payments
          were not tracked. The data cleanup phase will confirm them.
        </p>

        <div class="grid-layout" style="grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); margin-bottom: 30px">
          <section class="section-group">
            <label class="section-label">Customer</label>
            <dl class="adm-kv">
              <dt>Name</dt><dd>{{ d.billTo.clientName || "—" }}</dd>
              <dt>Address</dt><dd>{{ d.billTo.address || "—" }}</dd>
              <dt>Phone</dt><dd>{{ d.billTo.phone || "—" }}</dd>
              <dt>Email</dt><dd>{{ d.billTo.email || "—" }}</dd>
            </dl>
          </section>
          <section class="section-group">
            <label class="section-label">Amounts</label>
            <dl class="adm-kv">
              <dt>Subtotal</dt><dd class="num">{{ money(d.subtotal) }}</dd>
              <template v-if="d.discount > 0"><dt>Discount</dt><dd class="num">-{{ money(d.discount) }}</dd></template>
              <dt>HST</dt><dd class="num">{{ money(d.hst) }}</dd>
              <dt><strong>Total</strong></dt><dd class="num"><strong>{{ money(d.total) }}</strong></dd>
              <template v-if="d.depositPct > 0">
                <dt>Deposit requested</dt><dd class="num">{{ d.depositPct }}% = {{ money(round2((d.total * d.depositPct) / 100)) }}</dd>
              </template>
              <template v-if="d.type === 'INVOICE' || d.type === 'QUOTE'">
                <dt>{{ d.type === "QUOTE" ? "Deposits received" : "Paid" }}</dt><dd class="num">{{ money(d.amountPaid) }}</dd>
              </template>
              <template v-if="d.creditTotal > 0"><dt>Credit notes</dt><dd class="num">-{{ money(d.creditTotal) }}</dd></template>
              <template v-if="d.type === 'INVOICE'">
                <dt><strong>{{ d.balance < -0.004 ? "Credit owing" : "Balance due" }}</strong></dt>
                <dd class="num"><strong>{{ money(Math.abs(d.balance)) }}</strong></dd>
              </template>
            </dl>
          </section>
        </div>

        <!-- internal profit (admin only, never on the PDF or customer link) -->
        <section class="section-group" v-if="!d.legacy && (d.type === 'QUOTE' || d.type === 'INVOICE' || d.type === 'RECEIPT')">
          <label class="section-label">Lead &amp; profit (internal)</label>
          <div class="grid-layout">
            <div class="input-wrapper">
              <span class="field-hint">LEAD SOURCE</span>
              <select v-model="cost.leadSource">
                <option value="">Not set</option>
                <option v-for="l in leadSourcesOf(business)" :key="l" :value="l">{{ l }}</option>
              </select>
            </div>
            <div class="input-wrapper">
              <span class="field-hint">ACTUAL LEAD COST</span>
              <input v-model.number="cost.leadCost" type="number" step="0.01" min="0" />
            </div>
            <div class="input-wrapper" v-if="cost.leadSource">
              <span class="field-hint">PLATFORM JOB / LEAD ID</span>
              <input v-model="cost.leadPlatformId" />
            </div>
            <div class="input-wrapper" v-if="cost.leadSource">
              <span class="field-hint">LINK TO THE LEAD</span>
              <input v-model="cost.leadUrl" placeholder="https://" />
            </div>
            <div class="input-wrapper" v-for="(j, i) in cost.jobCosts" :key="i">
              <span class="field-hint">{{ j.label.toUpperCase() }} ({{ j.per === "door" ? "PER DOOR" : "PER JOB" }})</span>
              <input v-model.number="j.amount" type="number" step="0.01" min="0" />
            </div>
          </div>
          <div class="grid-layout" style="margin-top: 12px" v-if="partnerNames.length">
            <div class="input-wrapper">
              <span class="field-hint">PARTNER (PROFIT SHARE)</span>
              <select v-model="cost.partner.name" @change="partnerDefault">
                <option value="">None</option>
                <option v-for="n in partnerNames" :key="n" :value="n">{{ n }}</option>
              </select>
            </div>
            <div class="input-wrapper" v-if="cost.partner.name">
              <span class="field-hint">PARTNER %</span>
              <input v-model.number="cost.partner.pct" type="number" inputmode="numeric" min="0" max="100" />
            </div>
          </div>
          <div class="summary-card" style="margin-top: 12px">
            <div class="summary-row"><span>Revenue before HST (after discount{{ d.creditTotal > 0 ? ", less credits" : "" }})</span><span>{{ money(jp.revenue) }}</span></div>
            <!-- each cost: the actual expenses replace the estimate when entered (never both) -->
            <div class="summary-row" v-for="l in jp.lines.filter((x) => x.amount || x.estimate)" :key="l.label">
              <span>
                {{ l.label }}
                <span class="badge" :class="l.used === 'actual' ? 'paid' : 'unknown'">{{ l.used === "actual" ? "actual" : "estimate" }}</span>
                <span v-if="l.used === 'actual' && l.estimate" class="muted" style="font-size: 11px"> (estimate {{ money(l.estimate) }} dropped)</span>
              </span>
              <span>-{{ money(l.amount) }}</span>
            </div>
            <div class="summary-row" v-if="jp.subcontractors"><span>Subcontractors</span><span>-{{ money(jp.subcontractors) }}</span></div>
            <div class="summary-row" v-if="jp.partnerShare"><span>Partner share ({{ jp.partnerName }}, {{ jp.partnerPct }}%)</span><span>-{{ money(jp.partnerShare) }}</span></div>
            <div class="summary-row total-row">
              <span>Profit{{ profit.doors ? ` (${money(perDoor)} per door before partner)` : "" }}</span>
              <span class="total-amount" :style="jp.profit < 0 ? 'color:#f87171' : ''">{{ money(jp.profit) }}</span>
            </div>
          </div>
          <p v-if="jp.usedActual" class="muted" style="font-size: 12px">Estimated supplier cost on the quote was {{ money(jp.supplierEstimated) }}; the actual expenses replace it.</p>
          <p v-if="business?.features?.perDoorProfitWarning && profit.doors && perDoor < floor" class="adm-msg bad" style="margin-top: 12px">
            Profit is {{ money(perDoor) }} per door, below the {{ money(floor) }} minimum.
          </p>
          <p v-if="profit.missingCost.length" class="muted" style="font-size: 12px">No cost entered for: {{ profit.missingCost.join(", ") }}.</p>
          <p v-if="!d.costing" class="muted" style="font-size: 12px">No costing was saved with this document; supplier costs count as $0.</p>
          <button class="adm-btn" style="margin-top: 8px" :disabled="busy" @click="saveCost">Save lead, job costs &amp; partner</button>
        </section>

        <!-- job: install / warranty, expenses, mileage -->
        <section class="section-group" v-if="!d.legacy && (d.type === 'INVOICE' || d.type === 'RECEIPT')">
          <label class="section-label">Job</label>
          <div class="grid-layout">
            <label class="input-wrapper"><span class="field-hint">Install date</span><input type="date" v-model="jobDates.installDate" @change="autoWarranty" /></label>
            <label class="input-wrapper"><span class="field-hint">Warranty ends ({{ business.warrantyText || "default" }})</span><input type="date" v-model="jobDates.warrantyEndDate" /></label>
          </div>
          <button class="adm-btn" style="margin-top: 8px" :disabled="busy" @click="saveDates">Save dates</button>

          <div class="adm-row" style="margin-top: 18px; justify-content: space-between">
            <strong>Expenses ({{ money(jobExpenseTotals.subtotal) }} + HST {{ money(jobExpenseTotals.hst) }})</strong>
            <a class="adm-btn small primary" :href="link(`expenses/?job=${d.id}&add=1`)">+ Expense for this job</a>
          </div>
          <div class="adm-table-wrap" v-if="jobExpenses.length">
            <table class="adm-table cards">
              <thead><tr><th>Date</th><th>Vendor</th><th>Category</th><th class="num">Subtotal</th><th class="num">HST</th></tr></thead>
              <tbody>
                <tr v-for="e in jobExpenses.filter((x) => !x.voided)" :key="e.id">
                  <td data-label="Date">{{ e.date }}</td>
                  <td data-label="Vendor">{{ e.vendor }}<span v-if="e.subcontractorName" class="muted" style="font-size: 11px"> · {{ e.subcontractorName }}</span></td>
                  <td data-label="Category">{{ e.category }}</td>
                  <td data-label="Subtotal" class="num">{{ money(businessPart(e).subtotal) }}</td>
                  <td data-label="HST" class="num">{{ money(businessPart(e).hst) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="muted" style="font-size: 13px">No expenses linked yet. Until there are, profit uses the quote's estimated supplier cost.</p>
          <p class="muted" style="font-size: 13px; margin-top: 10px">
            Mileage for this job: {{ jobKm }} km
            <a :href="link('mileage/')" style="color: #f59e0b; margin-left: 6px">logbook</a>
          </p>
        </section>

        <!-- actions -->
        <section class="section-group">
          <label class="section-label">Actions</label>
          <div class="adm-row">
            <button v-if="canPay" class="adm-btn primary" @click="openPayment">
              {{ d.type === "QUOTE" ? "Record deposit" : "Record payment" }}
            </button>
            <template v-if="d.type === 'QUOTE' && ['open', 'accepted'].includes(d.status)">
              <button class="adm-btn primary" @click="convert" :disabled="busy">Convert to invoice</button>
              <button v-if="d.status === 'open'" class="adm-btn" @click="quoteStatus('accepted')" :disabled="busy">Mark accepted</button>
              <button class="adm-btn" @click="quoteStatus('declined')" :disabled="busy">Mark declined</button>
            </template>
            <template v-if="d.type === 'INVOICE'">
              <a class="adm-btn" :href="link(`documents/new/?creditFor=${d.id}`)">Credit note</a>
              <a class="adm-btn" :href="link(`documents/new/?replaces=${d.id}`)">Revise (new number)</a>
            </template>
            <button class="adm-btn danger" @click="openVoid(null)">Void {{ title.toLowerCase() }}</button>
          </div>
        </section>

        <!-- items -->
        <section class="section-group">
          <label class="section-label">Line items</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th><th>HST</th></tr></thead>
              <tbody>
                <tr v-for="(i, n) in d.items" :key="n">
                  <td data-label="Description">{{ i.desc }}</td>
                  <td data-label="Qty" class="num">{{ i.qty }}</td>
                  <td data-label="Price" class="num">{{ money(i.price) }}</td>
                  <td data-label="Total" class="num">{{ money(i.qty * i.price) }}</td>
                  <td data-label="HST">{{ i.taxable === false ? "No" : "Yes" }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="d.notes" class="muted" style="margin: 12px 0 0; white-space: pre-wrap">{{ d.notes }}</p>
        </section>

        <!-- payments -->
        <section class="section-group">
          <label class="section-label">{{ d.type === "QUOTE" ? "Deposits" : "Payments" }}</label>
          <p v-if="!d.payments.length" class="muted">None yet.</p>
          <div class="adm-table-wrap" v-else>
            <table class="adm-table cards">
              <thead>
                <tr><th>Receipt</th><th>Date</th><th>Method</th><th class="num">Amount</th><th class="num">Tip</th><th>Note</th><th></th></tr>
              </thead>
              <tbody>
                <tr v-for="p in d.payments" :key="p.id" :style="p.voided ? 'opacity:.55' : ''">
                  <td data-label="Receipt">
                    <strong>{{ p.receiptNumber }}</strong>
                    <div v-if="p.voided" class="badge void">void</div>
                    <div v-if="p.kind === 'deposit'" class="muted" style="font-size: 11px">deposit on {{ p.docNumber }}</div>
                  </td>
                  <td data-label="Date" style="white-space: nowrap">{{ p.date }}</td>
                  <td data-label="Method">{{ methodLabel(p.method) }}</td>
                  <td data-label="Amount" class="num">{{ money(p.amount) }}</td>
                  <td data-label="Tip" class="num">{{ p.tip ? money(p.tip) : "" }}</td>
                  <td data-label="Note">{{ p.voided ? p.voidReason : p.note }}</td>
                  <td>
                    <div class="adm-row" v-if="p.kind !== 'sale'">
                      <button class="adm-btn small" @click="receiptPdf(p, false)" :disabled="busy">PDF</button>
                      <button class="adm-btn small" @click="openEmail(p)" :disabled="busy || p.voided">Email</button>
                      <button v-if="!p.voided" class="adm-btn small danger" @click="openVoid(p)">Void</button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- credit notes -->
        <section class="section-group">
          <label class="section-label">Credit notes</label>
          <div v-for="c in d.creditNotes" :key="c.id">
            <a :href="link(`documents/${c.id}/`)" style="color: #fcd34d">{{ c.number }}</a>
            {{ c.issueDate }} · {{ money(c.total) }}
            <span class="badge" :class="c.status">{{ STATUS_LABELS[c.status] }}</span>
          </div>
        </section>

        <!-- email log -->
        <section class="section-group">
          <label class="section-label">Sent</label>
          <p v-if="!d.sends.length" class="muted">Not sent from the admin yet.</p>
          <div class="adm-table-wrap" v-else>
            <table class="adm-table cards">
              <thead><tr><th>When</th><th>To</th><th>Document</th><th>PDF version</th><th>By</th><th>Delivery</th></tr></thead>
              <tbody>
                <tr v-for="s in d.sends" :key="s.id">
                  <td data-label="When" style="white-space: nowrap">{{ fmtTime(s.sentAtISO) }}</td>
                  <td data-label="To">{{ s.to }}</td>
                  <td data-label="Document">{{ s.number }}</td>
                  <td data-label="PDF version">v{{ s.pdfVersion }}</td>
                  <td data-label="By" class="muted">{{ s.sentByEmail }}</td>
                  <td data-label="Delivery">
                    <span class="badge" :class="delivery[s.mailId]?.state === 'SUCCESS' ? 'paid' : delivery[s.mailId]?.state === 'ERROR' ? 'void' : 'open'">
                      {{ delivery[s.mailId]?.state || "…" }}
                    </span>
                    <div v-if="delivery[s.mailId]?.error" class="muted" style="font-size: 11px">{{ delivery[s.mailId].error }}</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- history -->
        <section class="section-group">
          <label class="section-label">Edit history</label>
          <p v-if="!d.history.length" class="muted">
            {{ d.legacy ? "No history (created before edit tracking)." : "History appears a few seconds after each change." }}
          </p>
          <div v-for="h in d.history" :key="h.id" style="border-bottom: 1px solid #263244; padding: 8px 0; font-size: 13px">
            <div>
              <strong>{{ h.action }}</strong> {{ h.collection === "payments" ? "payment" : h.collection === "documents.private" ? "customer details" : "document" }}
              <span class="muted">· {{ fmtTime(h.eventTime) }} · {{ h.byEmail || "system" }}</span>
            </div>
            <div v-if="h.action === 'update'" class="muted" style="font-size: 12px">
              <div v-for="(c, field) in h.changes" :key="field">
                {{ field }}: {{ short(c.from) }} → {{ short(c.to) }}
              </div>
            </div>
          </div>
        </section>
      </template>
    </div>

    <!-- payment dialog -->
    <div v-if="payDlg" class="adm-dialog" @click.self="payDlg = null">
      <div class="adm-stack">
        <h3>{{ d.type === "QUOTE" ? "Record deposit" : "Record payment" }} on {{ d.number }}</h3>
        <p class="muted" v-if="d.type === 'INVOICE'">Balance due: {{ money(d.balance) }}</p>
        <p class="muted" v-else-if="d.depositPct > 0">Requested deposit: {{ money(round2((d.total * d.depositPct) / 100)) }}</p>
        <label class="input-wrapper"><span class="field-hint">Date</span><input type="date" v-model="payDlg.date" /></label>
        <label class="input-wrapper"><span class="field-hint">Amount</span><input type="number" step="0.01" min="0" v-model.number="payDlg.amount" /></label>
        <label class="input-wrapper"><span class="field-hint">Method
          </span><select v-model="payDlg.method"><option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option></select>
        </label>
        <label class="input-wrapper"><span class="field-hint">Tip (optional, not applied to the balance)</span><input type="number" step="0.01" min="0" v-model.number="payDlg.tip" /></label>
        <label class="input-wrapper"><span class="field-hint">Note (optional)</span><input v-model="payDlg.note" /></label>
        <p v-if="overpayBy > 0" class="adm-msg" :class="overpayBy > SMALL_OVERPAYMENT ? 'bad' : ''">
          This is {{ money(overpayBy) }} more than the balance. It will show as a credit owing to the customer.
          <template v-if="overpayBy > SMALL_OVERPAYMENT"> If part of it is a tip, put that in the Tip field instead.</template>
        </p>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" @click="savePayment" :disabled="busy">Save & create receipt</button>
          <button class="adm-btn" @click="payDlg = null">Cancel</button>
        </div>
      </div>
    </div>

    <!-- email dialog -->
    <div v-if="mailDlg" class="adm-dialog" @click.self="mailDlg = null">
      <div class="adm-stack">
        <h3>Email {{ mailDlg.payment ? `receipt ${mailDlg.payment.receiptNumber}` : `${title.toLowerCase()} ${d.number}` }}</h3>
        <label class="input-wrapper"><span class="field-hint">To</span><input v-model="mailDlg.to" type="email" /></label>
        <label class="input-wrapper"><span class="field-hint">Subject</span><input v-model="mailDlg.subject" /></label>
        <label class="input-wrapper"><span class="field-hint">Message</span><textarea v-model="mailDlg.text" rows="9"></textarea></label>
        <p class="muted" style="font-size: 12px">
          Sent as "{{ business?.emailFromName || business?.name }}" &lt;{{ business?.emailFromAddress || "no From address set: see Settings" }}&gt;, replies to
          {{ business?.replyTo || business?.emailFromAddress }}. The PDF is
          generated now, saved as a new version and attached.
        </p>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn primary" @click="sendEmail" :disabled="busy">{{ busy ? "Sending…" : "Send" }}</button>
          <button class="adm-btn" @click="mailDlg = null">Cancel</button>
        </div>
      </div>
    </div>

    <!-- void dialog -->
    <div v-if="voidDlg" class="adm-dialog" @click.self="voidDlg = null">
      <div class="adm-stack">
        <h3>Void {{ voidDlg.payment ? `payment ${voidDlg.payment.receiptNumber}` : `${title.toLowerCase()} ${d.number}` }}</h3>
        <p class="muted">Nothing is deleted. It stays on record marked VOID, with your reason.</p>
        <label class="input-wrapper"><span class="field-hint">Reason (required)</span><input v-model="voidDlg.reason" /></label>
        <p v-if="dlgError" class="adm-msg bad">{{ dlgError }}</p>
        <div class="adm-row">
          <button class="adm-btn danger" @click="doVoid" :disabled="busy">Void</button>
          <button class="adm-btn" @click="voidDlg = null">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import {
  convertQuoteToInvoice,
  getDocumentFull,
  openStoredPdf,
  recordPayment,
  saveCosting,
  setQuoteStatus,
  storePdf,
  voidDocument,
  voidPayment,
} from "../../../js/admin/docService.js";
import { inject } from "vue";
import { loadJobExpenses, loadJobTrips, saveJobDates } from "../../../js/admin/expenses.js";
import { DEFAULT_WARRANTY_MONTHS, businessPart, expenseTotals, guessJobCostCode, jobProfit, warrantyEnd } from "../../../js/admin/bookkeeping.js";
import { computeProfit, leadSourcesOf, loadPricing } from "../../../js/admin/pricing.js";
import { buildDocumentPdf, buildPaymentReceiptPdf, pdfBlob } from "../../../js/admin/pdf.js";
import { defaultEmail, deliveryState, sendPdfEmail } from "../../../js/admin/mail.js";
import {
  PAYMENT_METHODS,
  SMALL_OVERPAYMENT,
  STATUS_LABELS,
  methodLabel,
  money,
  round2,
  todayISO,
} from "../../../js/admin/money.js";

const props = defineProps({ id: { type: String, required: true } });

const d = ref(null);
// Current business (from the URL, resolved by AdminGate).
const { business, link } = inject("admin");
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const dlgError = ref("");
const payDlg = ref(null);
const mailDlg = ref(null);
const voidDlg = ref(null);
const delivery = ref({});
const cost = ref({ leadSource: "", leadCost: 0, leadPlatformId: "", leadUrl: "", jobCosts: [], partner: { name: "", pct: 0 } });
const jobExpenses = ref([]);
const jobTrips = ref([]);
const jobDates = ref({ installDate: "", warrantyEndDate: "" });
const partnerNames = computed(() => (business.value?.partners || []).map((p) => p.name).filter(Boolean));
const jobExpenseTotals = computed(() => expenseTotals(jobExpenses.value));
const jobKm = computed(() => jobTrips.value.filter((t) => !t.voided && t.isBusiness !== false).reduce((s, t) => s + (Number(t.km) || 0), 0));
// Job profit: actual supplier costs from expenses replace the estimate when entered.
const jp = computed(() =>
  jobProfit({
    doc: d.value,
    costing: { leadCost: cost.value.leadCost, summary: { goodsCost: profit.value.goodsCost, jobCostTotal: profit.value.jobCostTotal, doors: profit.value.doors } },
    expenses: jobExpenses.value,
    partner: cost.value.partner,
    // Each job cost line for the whole job, with the expense category that replaces it.
    jobCostLines: (cost.value.jobCosts || []).map((j) => ({
      label: j.label,
      amount: (Number(j.amount) || 0) * (j.per === "door" ? Math.max(profit.value.doors, 1) : 1),
      categoryCode: j.categoryCode ?? guessJobCostCode(j.label),
    })),
  })
);
const perDoor = computed(() => (profit.value.doors ? Math.round((jp.value.beforePartner / profit.value.doors) * 100) / 100 : 0));
function partnerDefault() {
  const p = (business.value?.partners || []).find((x) => x.name === cost.value.partner.name);
  if (p) cost.value.partner.pct = Number(p.defaultPct) || 0;
}
function autoWarranty() {
  if (jobDates.value.installDate && !jobDates.value.warrantyEndDate) {
    jobDates.value.warrantyEndDate = warrantyEnd(jobDates.value.installDate, business.value?.warrantyMonths ?? DEFAULT_WARRANTY_MONTHS);
  }
}
async function saveDates() {
  await run(() => saveJobDates(d.value.id, jobDates.value), "Job dates saved.");
  await load();
}
const floor = ref(0);
const profit = computed(() => {
  const x = d.value;
  const lines = (x?.items || []).map((i, n) => ({ ...i, ...(x.costing?.lines?.[n] || {}) }));
  return computeProfit({ lines, discount: x?.discount || 0, leadCost: cost.value.leadCost, jobCosts: cost.value.jobCosts, floor: floor.value });
});

const title = computed(() => {
  if (!d.value) return "";
  if (d.value.type === "QUOTE") return d.value.quoteKind === "estimate" ? "Estimate" : "Quote";
  return { INVOICE: "Invoice", RECEIPT: "Receipt", CREDIT_NOTE: "Credit note" }[d.value.type] || d.value.type;
});
const canPay = computed(
  () => d.value && !d.value.legacy && ((d.value.type === "INVOICE" && d.value.status !== "void") || (d.value.type === "QUOTE" && ["open", "accepted"].includes(d.value.status)))
);
const links = computed(() => {
  const x = d.value;
  if (!x) return [];
  return [
    x.convertedFrom && { label: "Converted from quote", id: x.convertedFrom, number: x.convertedFromNumber },
    x.convertedTo && { label: "Converted to invoice", id: x.convertedTo, number: x.convertedToNumber },
    x.replacesDocId && { label: "Replaces", id: x.replacesDocId, number: x.replacesNumber },
    x.replacedBy && { label: "Replaced by", id: x.replacedBy, number: x.replacedByNumber },
    x.revisesDocId && { label: "Credit for invoice", id: x.revisesDocId, number: x.revisesNumber },
  ].filter(Boolean);
});
const overpayBy = computed(() => {
  if (!payDlg.value || d.value.type !== "INVOICE") return 0;
  return round2(Math.max(0, (Number(payDlg.value.amount) || 0) - Math.max(0, d.value.balance)));
});

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "");
const short = (v) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s == null ? "—" : s.length > 80 ? `${s.slice(0, 80)}…` : s;
};

async function load() {
  error.value = "";
  try {
    const full = await getDocumentFull(props.id, { legacyBizId: business.value.ownsLegacyRecords ? business.value.id : null });
    if (!full) throw new Error("Document not found.");
    // A document only opens under its own business.
    if (full.bizId !== business.value.id) throw new Error(`This document does not belong to ${business.value.name}.`);
    d.value = full;
    const pricing = await loadPricing(full.bizId).catch(() => null);
    floor.value = full.costing?.profitFloorPerDoor ?? pricing?.profitFloorPerDoor ?? 0;
    cost.value = {
      leadSource: full.costing?.leadSource || "",
      leadCost: full.costing?.leadCost ?? 0,
      leadPlatformId: full.costing?.leadPlatformId || "",
      leadUrl: full.costing?.leadUrl || "",
      jobCosts: (full.costing?.jobCosts || pricing?.jobCosts || []).map((j) => ({ ...j })),
      partner: { name: full.costing?.partner?.name || "", pct: full.costing?.partner?.pct ?? 0 },
    };
    jobDates.value = { installDate: full.installDate || "", warrantyEndDate: full.warrantyEndDate || "" };
    if (!full.legacy) {
      [jobExpenses.value, jobTrips.value] = await Promise.all([loadJobExpenses(full.bizId, full.id).catch(() => []), loadJobTrips(full.bizId, full.id).catch(() => [])]);
    }
    for (const s of full.sends) deliveryState(s.mailId).then((st) => (delivery.value = { ...delivery.value, [s.mailId]: st }));
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function run(fn, okText) {
  busy.value = true;
  dlgError.value = "";
  try {
    await fn();
    if (okText) notice.value = okText;
    return true;
  } catch (e) {
    console.error(e);
    dlgError.value = e.message;
    if (!payDlg.value && !mailDlg.value && !voidDlg.value) error.value = e.message;
    return false;
  } finally {
    busy.value = false;
  }
}

// ---- PDFs
const docPdf = () => buildDocumentPdf({ business: business.value, d: d.value, payments: d.value.payments, creditNotes: d.value.creditNotes });
function receiptHistory(p) {
  const list = d.value.payments.filter((x) => x.kind !== "sale");
  return list.slice(0, list.findIndex((x) => x.id === p.id) + 1);
}
const paymentPdf = (p) => buildPaymentReceiptPdf({ business: business.value, d: d.value, payment: p, history: receiptHistory(p) });

async function viewPdf(download) {
  await run(async () => {
    // Old records: open the PDF that was saved at the time.
    if (d.value.legacy && d.value.storagePath && !download) return openStoredPdf(d.value.storagePath);
    const pdf = await docPdf();
    if (download) pdf.save(`${d.value.number}.pdf`);
    else window.open(pdf.output("bloburl"), "_blank");
  });
}
async function receiptPdf(p, download) {
  await run(async () => {
    const pdf = await paymentPdf(p);
    if (download) pdf.save(`${p.receiptNumber}.pdf`);
    else window.open(pdf.output("bloburl"), "_blank");
  });
}

// ---- payments
function openPayment() {
  dlgError.value = "";
  const suggested =
    d.value.type === "INVOICE"
      ? Math.max(0, d.value.balance)
      : d.value.depositPct > 0
        ? round2((d.value.total * d.value.depositPct) / 100)
        : 0;
  payDlg.value = { date: todayISO(), amount: suggested, method: "E-Transfer", tip: 0, note: "" };
}
async function savePayment() {
  if (overpayBy.value > SMALL_OVERPAYMENT && !confirm(`Record an overpayment of ${money(overpayBy.value)}?`)) return;
  if (!confirm(`Record ${money(payDlg.value.amount)} and issue a receipt as ${business.value.name}?`)) return;
  let created = null;
  const ok = await run(async () => {
    created = await recordPayment(d.value.id, payDlg.value);
  });
  if (!ok) return;
  payDlg.value = null;
  await load();
  // Archive the receipt PDF.
  const p = d.value.payments.find((x) => x.id === created.id);
  if (p) {
    await run(async () => {
      const pdf = await paymentPdf(p);
      await storePdf({ collectionName: "payments", id: p.id, bizId: p.bizId, type: "RECEIPT", number: p.receiptNumber, currentVersion: p.pdfVersion, blob: pdfBlob(pdf) });
    });
    notice.value = `Payment recorded. Receipt ${created.receiptNumber} created.`;
    await load();
  }
}

// ---- email
function openEmail(payment) {
  dlgError.value = "";
  const x = d.value;
  const balanceLine =
    payment
      ? payment.kind === "deposit"
        ? `We received your deposit of ${money(payment.amount)}.`
        : `We received your payment of ${money(payment.amount)}. ${payment.balanceAfter > 0.004 ? `Remaining balance: ${money(payment.balanceAfter)}.` : "Your invoice is paid in full."}`
      : x.type === "INVOICE" && x.balance > 0.004
        ? `Balance due: ${money(x.balance)}${x.dueDate ? ` by ${x.dueDate}` : ""}.`
        : x.type === "QUOTE" && x.depositPct > 0
          ? `A ${x.depositPct}% deposit (${money(round2((x.total * x.depositPct) / 100))}) confirms the job.`
          : "";
  const t = defaultEmail({
    business: business.value,
    title: payment ? "Receipt" : title.value,
    number: payment ? payment.receiptNumber : x.number,
    customerName: x.billTo.clientName,
    balanceLine,
  });
  mailDlg.value = { payment, to: x.billTo.email || "", subject: t.subject, text: t.text };
}
async function sendEmail() {
  const m = mailDlg.value;
  if (!confirm(`Sending as ${business.value.name} to ${m.to}. Send now?`)) return;
  const ok = await run(async () => {
    const p = m.payment;
    const pdf = p ? await paymentPdf(p) : await docPdf();
    const number = p ? p.receiptNumber : d.value.number;
    const stored = await storePdf({
      collectionName: p ? "payments" : "documents",
      id: p ? p.id : d.value.id,
      bizId: d.value.bizId,
      type: p ? "RECEIPT" : d.value.type,
      number,
      currentVersion: p ? p.pdfVersion : d.value.pdfVersion,
      blob: pdfBlob(pdf),
    });
    await sendPdfEmail({
      business: business.value,
      to: m.to,
      subject: m.subject,
      text: m.text,
      pdf,
      filename: `${number}.pdf`,
      ref: { docId: d.value.id, paymentId: p ? p.id : null, number, pdfVersion: stored.version, storagePath: stored.path },
    });
  }, `Email queued to ${m.to}. Delivery status updates below.`);
  if (ok) {
    mailDlg.value = null;
    await load();
    setTimeout(load, 8000);
  }
}

// ---- internal costing
async function saveCost() {
  const x = d.value;
  await run(
    () =>
      saveCosting(
        x.id,
        {
          ...cost.value,
          partner: cost.value.partner?.name ? cost.value.partner : null,
          lines: x.costing?.lines || x.items.map(() => ({ cost: null, kind: "", size: "" })),
          profitFloorPerDoor: floor.value,
          summary: profit.value,
        },
        x.bizId
      ),
    "Lead and job costs saved."
  );
  await load();
}

// ---- void / quote / convert
function openVoid(payment) {
  dlgError.value = "";
  voidDlg.value = { payment, reason: "" };
}
async function doVoid() {
  const v = voidDlg.value;
  const ok = await run(() => (v.payment ? voidPayment(v.payment.id, v.reason) : voidDocument(d.value.id, v.reason)), "Voided.");
  if (ok) {
    voidDlg.value = null;
    await load();
  }
}
async function quoteStatus(s) {
  if (await run(() => setQuoteStatus(d.value.id, s), `Quote marked ${s}.`)) await load();
}
async function convert() {
  if (!confirm(`Issue an invoice as ${business.value.name} from ${d.value.number}? Deposits move to the new invoice.`)) return;
  let res = null;
  const ok = await run(async () => {
    res = await convertQuoteToInvoice(d.value.id, { issueDate: todayISO(), bizId: d.value.bizId });
  });
  if (ok) window.location.href = link(`documents/${res.id}/`);
}
</script>

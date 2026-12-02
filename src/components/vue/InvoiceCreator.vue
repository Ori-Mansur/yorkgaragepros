<template>
  <div class="invoice-container">
    <div class="invoice-generator">
      <header class="header">
        <div class="brand">
          <h2>{{ business?.name || "York Garage Pros" }}</h2>
          <span class="sub-brand">Document Management System</span>
        </div>

        <div class="doc-toggle" v-if="mode === 'new'">
          <button
            v-for="t in ['QUOTE', 'INVOICE', 'RECEIPT']"
            :key="t"
            @click="form.type = t"
            :class="{ active: form.type === t }"
          >
            {{ t }}
          </button>
        </div>
        <div class="doc-toggle" v-else>
          <button class="active">{{ mode === "credit" ? "CREDIT NOTE" : "REVISED INVOICE" }}</button>
        </div>
      </header>

      <p v-if="loadError" class="banner bad">{{ loadError }}</p>
      <p v-if="mode === 'credit' && source" class="banner">
        Credit note for <strong>{{ source.number }}</strong> (total {{ money(source.total) }}, balance
        {{ money(source.balance) }}). Enter the amounts being credited as positive numbers.
      </p>
      <p v-if="mode === 'revise' && source" class="banner">
        Revising <strong>{{ source.number }}</strong>. Saving issues a new invoice number, voids
        {{ source.number }} (it stays on record) and moves its payments to the new invoice.
      </p>

      <section class="section-group">
        <label class="section-label">Document Tracking</label>
        <div class="grid-layout">
          <div class="input-wrapper">
            <span class="field-hint">BUSINESS</span>
            <select v-model="form.bizId" :disabled="mode !== 'new'">
              <option v-for="b in businessList" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </div>
          <div class="input-wrapper">
            <span class="field-hint">REFERENCE NUMBER</span>
            <input disabled :value="nextNumberLabel" />
          </div>
          <div class="input-wrapper">
            <span class="field-hint">ISSUE DATE</span>
            <input v-model="form.issueDate" type="date" />
          </div>
          <div class="input-wrapper" v-if="docType === 'INVOICE'">
            <span class="field-hint">DUE DATE</span>
            <input v-model="form.dueDate" type="date" />
          </div>
          <div class="input-wrapper" v-if="docType === 'QUOTE'">
            <span class="field-hint">VALID UNTIL</span>
            <input v-model="form.validUntil" type="date" />
          </div>
          <div class="input-wrapper" v-if="docType === 'QUOTE'">
            <span class="field-hint">QUOTE KIND</span>
            <select v-model="form.quoteKind">
              <option value="firm">Firm quote</option>
              <option value="estimate">Estimate (size not confirmed)</option>
            </select>
          </div>
          <div class="input-wrapper" v-if="docType === 'QUOTE' || docType === 'INVOICE'">
            <span class="field-hint">DEPOSIT REQUESTED %</span>
            <input v-model.number="form.depositPct" type="number" min="0" max="100" placeholder="0" />
          </div>
          <div class="input-wrapper" v-if="docType === 'RECEIPT'">
            <span class="field-hint">PAYMENT METHOD</span>
            <select v-model="form.paymentMethod">
              <option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </div>
        </div>
      </section>

      <section class="section-group" v-if="mode === 'new' && (docType === 'INVOICE' || docType === 'QUOTE')">
        <label class="section-label">{{ docType === "QUOTE" ? "Deposit received now (optional)" : "Payment / deposit received now (optional)" }}</label>
        <div class="grid-layout">
          <input v-model.number="form.payNowAmount" type="number" min="0" step="0.01" placeholder="Amount 0.00" />
          <select v-model="form.payNowMethod">
            <option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option>
          </select>
        </div>
        <p class="hint" v-if="form.payNowAmount > 0">Recorded as a payment with its own receipt number.</p>
      </section>

      <section class="section-group">
        <label class="section-label">{{ docType === "RECEIPT" ? "Customer details" : "Bill to:" }}</label>
        <div class="grid-layout">
          <input v-model="form.billTo.name" placeholder="Full Name / Business" required class="span-all" />
          <gmp-place-autocomplete
            v-if="mode === 'new'"
            @gmp-select="onPlaceSelect"
            class="span-all"
            requested-region="CA"
            name="string"
          ></gmp-place-autocomplete>
          <input v-model="form.billTo.address" placeholder="Service address (with postal code)" class="span-all" />
          <input v-model="form.billTo.email" placeholder="Email Address" />
          <input v-model="form.billTo.phone" placeholder="(000) 000-0000" />
        </div>
      </section>

      <section class="section-group">
        <label class="section-label">Products / Services</label>
        <div v-for="(item, index) in form.items" :key="index" class="item-row">
          <input v-model="item.desc" placeholder="Description" class="item-desc" />
          <input v-model.number="item.qty" type="number" placeholder="Qty" class="item-qty" />
          <input v-model.number="item.price" type="number" step="0.01" placeholder="Price" class="item-price" />
          <label class="taxable-toggle" title="Charge HST on this line">
            <input type="checkbox" v-model="item.taxable" /> HST
          </label>
          <button class="remove-btn" @click="removeItem(index)" title="Remove">✕</button>
        </div>
        <button class="add-btn" @click="addItem">+ ADD LINE ITEM</button>
      </section>

      <section class="promo-box" v-if="mode !== 'credit'">
        <label class="section-label">Promotion / Discount</label>
        <div class="promo-grid">
          <input v-model="form.promoLabel" placeholder="Promo name / flyer code (Optional)" />
          <div class="promo-inputs">
            <select v-model="form.discountType">
              <option value="fixed">$</option>
              <option value="percent">%</option>
            </select>
            <input v-model.number="form.discountValue" type="number" placeholder="0" />
          </div>
        </div>
      </section>

      <section class="section-group" v-if="mode !== 'new'">
        <label class="section-label">{{ mode === "credit" ? "Reason for credit (required)" : "Reason for revision (required)" }}</label>
        <input v-model="form.reason" placeholder="e.g. Customer chose a different opener; price adjusted" />
      </section>

      <section class="section-group">
        <label class="section-label">Notes / Terms</label>
        <textarea
          v-model="form.notes"
          placeholder="Enter any specific terms, warranty info, or job notes here..."
          class="notes-textarea"
        ></textarea>
      </section>

      <footer class="summary-footer">
        <div class="summary-card">
          <div class="summary-row">
            <span>Subtotal</span>
            <span>CA{{ money(totals.subtotal) }}</span>
          </div>
          <div class="summary-row" v-if="totals.discount > 0">
            <span>Discount</span>
            <span>-CA{{ money(totals.discount) }}</span>
          </div>
          <div class="summary-row tax-row">
            <label class="tax-toggle">
              <input type="checkbox" v-model="form.hstEnabled" />
              HST (13%)
            </label>
            <span>CA{{ money(totals.hst) }}</span>
          </div>
          <div class="summary-row total-row">
            <span>{{ totalLabel }}</span>
            <span class="total-amount">CA{{ money(totals.total) }}</span>
          </div>
          <div class="summary-row" v-if="(docType === 'QUOTE' || docType === 'INVOICE') && form.depositPct > 0">
            <span>Deposit requested ({{ form.depositPct }}%)</span>
            <span class="deposit-amount">CA{{ money(round2((totals.total * form.depositPct) / 100)) }}</span>
          </div>
          <div class="summary-row" v-if="form.payNowAmount > 0">
            <span>Received now</span>
            <span class="deposit-amount">-CA{{ money(form.payNowAmount) }}</span>
          </div>
        </div>

        <p v-if="errorText" class="banner bad">{{ errorText }}</p>
        <button class="generate-btn" :disabled="saving || !!loadError" @click="save">
          {{ saving ? "SAVING…" : `SAVE & ISSUE ${docTitle.toUpperCase()}` }}
        </button>
      </footer>
    </div>
  </div>
</template>

<script setup>
// Issue invoices, quotes, sales receipts, credit notes and revised invoices.
// Numbers are assigned when saving (Firestore transaction), never in advance.
import { computed, onMounted, reactive, ref } from "vue";
import { setOptions, importLibrary } from "@googlemaps/js-api-loader";
import { loadBusinesses, sortedBusinesses } from "../../js/admin/businesses.js";
import {
  counterId,
  createDocument,
  getDocumentFull,
  loadCounters,
  recordPayment,
  storePdf,
} from "../../js/admin/docService.js";
import { buildDocumentPdf, pdfBlob } from "../../js/admin/pdf.js";
import { computeTotals, money, PAYMENT_METHODS, round2, todayISO } from "../../js/admin/money.js";

// --- mode from the URL: new | credit (?creditFor=id) | revise (?replaces=id)
const params = new URLSearchParams(window.location.search);
const creditFor = params.get("creditFor");
const replaces = params.get("replaces");
const mode = creditFor ? "credit" : replaces ? "revise" : "new";

const businesses = ref({});
const counters = ref({});
const source = ref(null);
const loadError = ref("");
const errorText = ref("");
const saving = ref(false);

const OLD_METHODS = { "Credit Card": "card", Debit: "card", "E-Transfer": "etransfer", Cash: "cash" };

const form = reactive({
  type: ["QUOTE", "INVOICE", "RECEIPT"].includes(params.get("type")) ? params.get("type") : "RECEIPT",
  bizId: params.get("biz") || "ygp",
  issueDate: todayISO(),
  dueDate: "",
  validUntil: "",
  quoteKind: "firm",
  depositPct: 0,
  paymentMethod: "cash",
  payNowAmount: 0,
  payNowMethod: "etransfer",
  billTo: { name: "", address: "", email: "", phone: "" },
  notes: "1-year warranty on parts and labour",
  promoLabel: "",
  discountType: "fixed",
  discountValue: 0,
  hstEnabled: true,
  reason: "",
  items: [{ desc: "Spring", qty: 1, price: 325, taxable: true }],
});

const docType = computed(() => (mode === "credit" ? "CREDIT_NOTE" : mode === "revise" ? "INVOICE" : form.type));
const docTitle = computed(
  () => ({ INVOICE: mode === "revise" ? "Revised invoice" : "Invoice", QUOTE: form.quoteKind === "estimate" ? "Estimate" : "Quote", RECEIPT: "Receipt", CREDIT_NOTE: "Credit note" })[docType.value]
);
const businessList = computed(() => sortedBusinesses(businesses.value).filter((b) => b.active !== false));
const business = computed(() => businesses.value[form.bizId]);
const totals = computed(() => computeTotals(form.items, form));
const totalLabel = computed(
  () => ({ RECEIPT: "Total Paid", QUOTE: "Quoted Total", CREDIT_NOTE: "Total Credit", INVOICE: "Invoice Total" })[docType.value]
);
const nextNumberLabel = computed(() => {
  const c = counters.value[counterId(form.bizId, docType.value)];
  if (!c) return "Numbering not set up (Settings)";
  return `${c.prefix}-${c.next} (assigned on save)`;
});

const addItem = () => form.items.push({ desc: "", qty: 1, price: 0, taxable: true });
const removeItem = (index) => form.items.length > 1 && form.items.splice(index, 1);

onMounted(async () => {
  try {
    const [biz, ctr] = await Promise.all([loadBusinesses(), loadCounters()]);
    businesses.value = biz;
    counters.value = ctr;
    if (mode === "new" && biz[form.bizId]?.defaultNotes !== undefined) form.notes = biz[form.bizId].defaultNotes;
    if (mode !== "new") await loadSource(creditFor || replaces);
  } catch (e) {
    loadError.value = e.message;
  }
  initPlaces();
});

async function loadSource(id) {
  const d = await getDocumentFull(id);
  if (!d) throw new Error("Original invoice not found.");
  if (d.legacy) throw new Error("Old records can be credited or revised after the data cleanup phase.");
  if (d.type !== "INVOICE") throw new Error(`${d.number} is not an invoice.`);
  if (d.status === "void") throw new Error(`${d.number} is void.`);
  source.value = d;
  form.bizId = d.bizId;
  form.billTo = { name: d.billTo.name || "", address: d.billTo.address || "", email: d.billTo.email || "", phone: d.billTo.phone || "" };
  form.hstEnabled = (d.hstRate ?? 0.13) > 0;
  form.notes = mode === "credit" ? "" : d.notes || "";
  if (mode === "revise") {
    form.items = d.items.map((i) => ({ ...i }));
    form.dueDate = d.dueDate || "";
    form.depositPct = d.depositPct || 0;
    form.promoLabel = d.promoLabel || "";
    form.discountType = d.discountType || "fixed";
    form.discountValue = d.discountValue || 0;
  } else {
    form.items = [{ desc: `Credit for ${d.number}: `, qty: 1, price: 0, taxable: true }];
    form.discountValue = 0;
  }
}

// --- Google Places address autocomplete (unchanged behaviour)
async function initPlaces() {
  const apiKey = import.meta.env.PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!apiKey) return;
  setOptions({ key: apiKey, version: "beta" });
  try {
    await importLibrary("places");
  } catch (e) {
    console.error("Google Maps failed to load:", e);
  }
}
const onPlaceSelect = async (event) => {
  const { placePrediction } = event;
  if (!placePrediction) return;
  try {
    const place = placePrediction.toPlace();
    await place.fetchFields({ fields: ["formattedAddress", "addressComponents", "location"] });
    form.billTo.address = place.formattedAddress;
  } catch (error) {
    console.error("Error fetching place details:", error);
  }
};

// --- validation (same rules as before, plus credit/revise reason)
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const phoneRegex = /^(\+\d{1,2}\s?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/;
function validate() {
  if (!form.billTo.name.trim()) return "Client name is required.";
  if (form.billTo.email && !emailRegex.test(form.billTo.email)) return "Please enter a valid email address.";
  if (!form.billTo.phone) return "Phone number is required.";
  if (!phoneRegex.test(form.billTo.phone)) return "Phone format must be (905) 000-0000.";
  if (!form.items.some((i) => String(i.desc).trim())) return "Please add at least one service or part.";
  if (!(totals.value.total > 0)) return "The total must be more than $0.";
  if (mode !== "new" && !form.reason.trim()) return "Please enter a reason.";
  if (mode === "credit" && source.value && totals.value.total > source.value.total - (source.value.creditTotal || 0) + 0.004) {
    return "The credit is larger than the invoice.";
  }
  if (!counters.value[counterId(form.bizId, docType.value)]) return "Numbering is not set up yet: open Settings > Numbering.";
  return "";
}

async function save() {
  errorText.value = validate();
  if (errorText.value) return;
  saving.value = true;
  try {
    const { id } = await createDocument({
      ...form,
      type: docType.value,
      revisesDocId: mode === "credit" ? creditFor : null,
      creditReason: mode === "credit" ? form.reason : "",
      replacesDocId: mode === "revise" ? replaces : null,
      replaceReason: mode === "revise" ? form.reason : "",
      paymentMethod: OLD_METHODS[form.paymentMethod] || form.paymentMethod,
    });

    if (mode === "new" && form.payNowAmount > 0 && (docType.value === "INVOICE" || docType.value === "QUOTE")) {
      await recordPayment(id, { date: form.issueDate, amount: form.payNowAmount, tip: 0, method: form.payNowMethod, note: "Received at issue" });
    }

    // Archive the issued PDF (private Storage) and give a local copy, as before.
    const full = await getDocumentFull(id);
    const pdf = await buildDocumentPdf({ business: { id: full.bizId, ...business.value }, d: full, payments: full.payments, creditNotes: full.creditNotes });
    await storePdf({ collectionName: "documents", id, bizId: full.bizId, number: full.number, currentVersion: 0, blob: pdfBlob(pdf) });
    pdf.save(`${full.number}.pdf`);

    window.location.href = `/admin/documents/${id}/`;
  } catch (e) {
    console.error(e);
    errorText.value = e.message || "Could not save.";
    saving.value = false;
  }
}
</script>


<style scoped>
@import "../../styles/global.css";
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
</style>

<style scoped>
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
</style>

<template>
  <div class="invoice-container">
    <div class="invoice-generator">
      <header class="header">
        <div class="brand">
          <h2>{{ business?.name }}</h2>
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
        <div v-if="mode === 'new'" style="margin-bottom: 12px">
          <div v-if="customer" class="banner" style="margin: 0">
            Customer: <strong>{{ customer.clientName }}</strong> {{ customer.phone }}
            <a :href="link(`customers/${customer.id}/`)" style="color: inherit; margin-left: 8px">open</a>
            <button class="adm-btn small" style="margin-left: 8px" @click="clearCustomer">Change</button>
          </div>
          <template v-else>
            <input v-model="customerQuery" placeholder="Find a customer: name, phone, email or address (or fill in below for a new one)" />
            <div v-if="customerHits.length" class="summary-card" style="margin-top: 6px; padding: 8px">
              <div v-for="c in customerHits" :key="c.id" class="adm-row" style="padding: 4px 0">
                <button class="adm-btn small" @click="pickCustomer(c)">Use</button>
                <span>{{ c.clientName }}</span>
                <span class="muted" style="font-size: 12px">{{ c.phone }} {{ c.email }} {{ c.address }}</span>
              </div>
            </div>
          </template>
        </div>
        <div class="grid-layout">
          <input v-model="form.billTo.clientName" placeholder="Full Name / Business" required class="span-all" />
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
          <template v-if="features.vehicleFields">
            <input v-model="form.vehicle.description" placeholder="Vehicle: year / make / model" class="span-all" />
            <input v-model="form.vehicle.vin" placeholder="VIN" />
            <input v-model="form.vehicle.odometer" placeholder="Odometer (km)" />
          </template>
        </div>
      </section>

      <section class="section-group">
        <label class="section-label">Products / Services</label>
        <div v-if="mode !== 'credit'" style="margin-bottom: 12px">
          <select v-if="presetGroups.length" v-model="presetPick" @change="addPreset">
            <option value="">+ Add from presets…</option>
            <optgroup v-for="g in presetGroups" :key="g.value" :label="g.label">
              <option v-for="pr in g.items" :key="pr.id" :value="pr.id">
                {{ pr.name }} · {{ money(pr.price) }}{{ pr.isEmergencyRate ? " (after-hours)" : "" }}{{ pr.taxable === false ? " · no HST" : "" }}
              </option>
            </optgroup>
          </select>
          <p v-else class="hint">
            No presets for {{ business?.name || "this business" }} yet.
            <a :href="link('presets/')" style="color: #f59e0b">Add presets</a>
          </p>
        </div>
        <div v-for="(item, index) in form.items" :key="index" class="item-row" :class="{ missing: item.priceMissing }">
          <input v-model="item.desc" placeholder="Description" class="item-desc" />
          <input v-model.number="item.qty" type="number" placeholder="Qty" class="item-qty" />
          <input
            v-model.number="item.price"
            type="number"
            step="0.01"
            :placeholder="item.priceMissing ? 'Set price' : 'Price'"
            class="item-price"
            @input="item.priceMissing = false"
          />
          <input
            v-if="mode !== 'credit'"
            v-model.number="item.cost"
            type="number"
            step="0.01"
            placeholder="Cost"
            class="item-cost"
            title="Your cost (internal, never shown to the customer)"
          />
          <label class="taxable-toggle" title="Charge HST on this line">
            <input type="checkbox" v-model="item.taxable" /> HST
          </label>
          <button class="remove-btn" @click="removeItem(index)" title="Remove">✕</button>
        </div>
        <button class="add-btn" @click="addItem">+ ADD LINE ITEM</button>
        <!-- Oil change / one-off parts / labour: shown by the business's features -->
        <template v-if="mode !== 'credit' && pricing && (features.oilChange || features.customParts || features.labour)">
          <div class="adm-row" style="margin-top: 8px">
            <button v-if="features.oilChange" class="adm-btn" @click="auto.panel = auto.panel === 'oil' ? '' : 'oil'">+ Oil change</button>
            <button v-if="features.customParts" class="adm-btn" @click="auto.panel = auto.panel === 'part' ? '' : 'part'">+ Custom part</button>
            <button v-if="features.labour" class="adm-btn" @click="auto.panel = auto.panel === 'labour' ? '' : 'labour'">+ Labour</button>
            <label v-if="features.labour" class="taxable-toggle" style="margin-left: auto">
              <input type="checkbox" v-model="form.labourShown" /> Show labour as its own line
            </label>
          </div>
          <div v-if="auto.panel === 'oil'" class="summary-card" style="margin-top: 12px">
            <div class="grid-layout">
              <div class="input-wrapper"><span class="field-hint">OIL COST ({{ (pricing.oil?.supplier || "SUPPLIER").toUpperCase() }}, PRE-TAX, NO ECO FEE)</span><input v-model.number="auto.oilCost" type="number" step="0.01" min="0" /></div>
              <div class="input-wrapper"><span class="field-hint">OIL FILTER COST</span><input v-model.number="auto.filterCost" type="number" step="0.01" min="0" /></div>
              <div class="input-wrapper"><span class="field-hint">PRICE</span><input v-model.number="auto.oilPrice" type="number" step="0.01" min="0" :placeholder="oilSuggested == null ? 'set markup in Pricing' : String(oilSuggested)" /></div>
              <div class="input-wrapper"><span class="field-hint">ECO FEE (OWN LINE)</span><input v-model.number="auto.ecoFee" type="number" step="0.01" min="0" /></div>
            </div>
            <p class="hint">Price = oil + filter + {{ money(pricing.oil?.markup || 0) }} markup. Change the filter for odd vehicles, or type a price to override.</p>
            <button class="add-btn" style="margin-top: 8px" @click="addOilChange">ADD OIL CHANGE</button>
          </div>
          <div v-if="auto.panel === 'part'" class="summary-card" style="margin-top: 12px">
            <div class="grid-layout">
              <div class="input-wrapper span-all"><span class="field-hint">PART (SHOWN TO CUSTOMER)</span><input v-model="auto.partDesc" placeholder="Front brake pads" /></div>
              <div v-if="features.vehicleFields" class="input-wrapper"><span class="field-hint">VEHICLE (YEAR / MAKE / MODEL)</span><input v-model="auto.vehicle" placeholder="2014 Honda Civic" /></div>
              <div class="input-wrapper"><span class="field-hint">PART NUMBER</span><input v-model="auto.partNumber" /></div>
              <div class="input-wrapper"><span class="field-hint">SUPPLIER (INTERNAL)</span><input v-model="auto.supplier" /></div>
              <div class="input-wrapper"><span class="field-hint">MY COST (INTERNAL)</span><input v-model.number="auto.partCost" type="number" step="0.01" min="0" /></div>
              <div class="input-wrapper"><span class="field-hint">QTY</span><input v-model.number="auto.partQty" type="number" min="1" /></div>
              <div class="input-wrapper"><span class="field-hint">PRICE EACH</span><input v-model.number="auto.partPrice" type="number" step="0.01" min="0" :placeholder="partSuggested == null ? 'set markup in Pricing' : String(partSuggested)" /></div>
            </div>
            <p class="hint" v-if="partSuggested != null">Suggested {{ money(partSuggested) }} = cost + parts markup. Type a price to override.</p>
            <button class="add-btn" style="margin-top: 8px" @click="addPart">ADD PART</button>
          </div>
          <div v-if="auto.panel === 'labour'" class="summary-card" style="margin-top: 12px">
            <div class="grid-layout">
              <div class="input-wrapper"><span class="field-hint">HOURS</span><input v-model.number="auto.hours" type="number" step="0.25" min="0" /></div>
              <div class="input-wrapper"><span class="field-hint">RATE / HOUR</span><input v-model.number="auto.rate" type="number" step="0.01" min="0" /></div>
            </div>
            <button class="add-btn" style="margin-top: 8px" @click="addLabour">ADD LABOUR</button>
          </div>
          <p v-if="!form.labourShown && foldPreview.error" class="banner bad" style="margin-top: 12px">{{ foldPreview.error }}</p>
          <p v-else-if="!form.labourShown && form.items.some((i) => i.kind === 'labour')" class="hint">
            The customer will not see a labour line: labour is added into the part prices (same total).
          </p>
        </template>

        <button v-if="mode !== 'credit' && pricing && features.doorPackages" class="add-btn" style="margin-top: 8px" @click="custom.open = !custom.open">
          {{ custom.open ? "CLOSE CUSTOM SIZE" : "+ CUSTOM SIZE DOOR" }}
        </button>
        <div v-if="custom.open" class="summary-card" style="margin-top: 12px">
          <div class="grid-layout">
            <div class="input-wrapper">
              <span class="field-hint">WIDTH (FT / IN)</span>
              <div class="adm-row" style="flex-wrap: nowrap"><input v-model.number="custom.wFt" type="number" min="1" /><input v-model.number="custom.wIn" type="number" min="0" max="11" /></div>
            </div>
            <div class="input-wrapper">
              <span class="field-hint">HEIGHT (FT / IN)</span>
              <div class="adm-row" style="flex-wrap: nowrap"><input v-model.number="custom.hFt" type="number" min="1" /><input v-model.number="custom.hIn" type="number" min="0" max="11" /></div>
            </div>
            <div class="input-wrapper">
              <span class="field-hint">{{ (pricing.supplier || "SUPPLIER").toUpperCase() }} COST (PRE-TAX)</span>
              <input v-model.number="custom.cost" type="number" step="0.01" min="0" />
            </div>
            <div class="input-wrapper">
              <span class="field-hint">DOOR INSTALLED PRICE</span>
              <input v-model.number="custom.override" type="number" step="0.01" min="0" :placeholder="customSuggested == null ? '' : String(customSuggested)" />
            </div>
          </div>
          <div class="adm-row" style="margin-top: 10px; font-size: 13px">
            <label class="taxable-toggle"><input type="checkbox" v-model="custom.lowHeadroom" /> Low headroom</label>
            <label class="taxable-toggle"><input type="checkbox" v-model="custom.highLift" /> High lift</label>
            <label class="taxable-toggle"><input type="checkbox" v-model="custom.verticalLift" /> Vertical lift</label>
          </div>
          <p class="hint">
            Size {{ customSize }}.
            <template v-if="customSuggested != null">
              Suggested {{ money(customSuggested) }} = cost + {{ money(pricing.doorMarkup) }} rounded up to {{ money(pricing.roundTo) }},
              minus {{ money(pricing.delivery?.price || 0) }} delivery/removal (its own line). Type a price to override.
            </template>
          </p>
          <p v-if="customError" class="banner bad" style="margin-top: 8px">{{ customError }}</p>
          <button class="add-btn" style="margin-top: 8px" @click="addCustomDoor">ADD {{ customSize }} DOOR PACKAGE</button>
        </div>
      </section>

      <!-- Internal only: never printed or shown to the customer -->
      <section class="section-group" v-if="mode !== 'credit' && pricing">
        <label class="section-label">Lead &amp; profit (internal, not on the document)</label>
        <div class="grid-layout">
          <div class="input-wrapper">
            <span class="field-hint">LEAD SOURCE</span>
            <select v-model="costing.leadSource" @change="onLeadSource">
              <option value="">Not set</option>
              <option v-for="l in leadSourcesOf(business)" :key="l" :value="l">{{ l }}</option>
            </select>
          </div>
          <div class="input-wrapper">
            <span class="field-hint">ACTUAL LEAD COST</span>
            <input v-model.number="costing.leadCost" type="number" step="0.01" min="0" />
          </div>
          <div class="input-wrapper" v-if="costing.leadSource">
            <span class="field-hint">PLATFORM JOB / LEAD ID</span>
            <input v-model="costing.leadPlatformId" placeholder="e.g. HomeStars lead #" />
          </div>
          <div class="input-wrapper" v-if="costing.leadSource">
            <span class="field-hint">LINK TO THE LEAD</span>
            <input v-model="costing.leadUrl" placeholder="https://" />
          </div>
          <div class="input-wrapper" v-for="(j, i) in costing.jobCosts" :key="i">
            <span class="field-hint">{{ j.label.toUpperCase() }} ({{ j.per === "door" ? "PER DOOR" : "PER JOB" }})</span>
            <input v-model.number="j.amount" type="number" step="0.01" min="0" />
          </div>
        </div>
        <div class="summary-card" style="margin-top: 12px">
          <div class="summary-row"><span>Revenue before HST (after discount)</span><span>{{ money(profit.revenue) }}</span></div>
          <div class="summary-row"><span>Supplier cost</span><span>-{{ money(profit.goodsCost) }}</span></div>
          <div class="summary-row"><span>Job costs</span><span>-{{ money(profit.jobCostTotal) }}</span></div>
          <div class="summary-row"><span>Lead cost</span><span>-{{ money(profit.leadCost) }}</span></div>
          <div class="summary-row total-row">
            <span>Profit{{ profit.doors ? ` (${profit.doors} door${profit.doors > 1 ? "s" : ""}: ${money(profit.perDoor)} each)` : "" }}</span>
            <span class="total-amount">{{ money(profit.profit) }}</span>
          </div>
        </div>
        <p v-if="features.perDoorProfitWarning && profit.belowFloor" class="banner bad" style="margin-top: 12px">
          Profit is {{ money(profit.perDoor) }} per door, below your {{ money(profit.floor) }} minimum.
        </p>
        <p v-if="profit.missingCost.length" class="hint">No cost entered for: {{ profit.missingCost.join(", ") }} (counted as $0).</p>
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
import { computed, onMounted, reactive, ref, watch } from "vue";
import { setOptions, importLibrary } from "@googlemaps/js-api-loader";
import { inject } from "vue";
import {
  counterId,
  createDocument,
  formatNumber,
  getDocumentFull,
  loadCounters,
  recordPayment,
  storePdf,
} from "../../js/admin/docService.js";
import { buildDocumentPdf, pdfBlob } from "../../js/admin/pdf.js";
import { createCustomer, findMatches, loadAllCustomers, loadBusinessCustomers } from "../../js/admin/customers.js";
import { PRESET_CATEGORIES, loadPresets, presetToLines } from "../../js/admin/presets.js";
import {
  leadSourcesOf,
  computeProfit,
  doorPackageLines,
  doorPriceFromCost,
  foldLabour,
  labourLine,
  loadPricing,
  oilChangeLines,
  oilChangePrice,
  partLine,
  partPriceFromCost,
  sizeLabel,
} from "../../js/admin/pricing.js";
import { computeTotals, money, PAYMENT_METHODS, round2, todayISO } from "../../js/admin/money.js";

// --- mode from the URL: new | credit (?creditFor=id) | revise (?replaces=id)
const params = new URLSearchParams(window.location.search);
const creditFor = params.get("creditFor");
const replaces = params.get("replaces");
const mode = creditFor ? "credit" : replaces ? "revise" : "new";

// Current business (from the URL, resolved by AdminGate): its record holds the
// defaults and the features that decide which tools are shown.
const { business, link } = inject("admin");
const features = computed(() => business.value?.features || {});
const counters = ref({});
const source = ref(null);
const loadError = ref("");
const errorText = ref("");
const saving = ref(false);

const form = reactive({
  type: ["QUOTE", "INVOICE", "RECEIPT"].includes(params.get("type")) ? params.get("type") : "RECEIPT",
  bizId: business.value.id,
  issueDate: todayISO(),
  dueDate: "",
  validUntil: "",
  quoteKind: "firm",
  depositPct: 0,
  paymentMethod: "Cash",
  payNowAmount: 0,
  payNowMethod: "E-Transfer",
  billTo: { clientName: "", address: "", email: "", phone: "" },
  notes: business.value.defaultNotes || "",
  promoLabel: "",
  discountType: "fixed",
  discountValue: 0,
  hstEnabled: true,
  reason: "",
  labourShown: true,
  vehicle: { description: "", vin: "", odometer: "" },
  items: [{ desc: "", qty: 1, price: 0, taxable: true }],
});

const docType = computed(() => (mode === "credit" ? "CREDIT_NOTE" : mode === "revise" ? "INVOICE" : form.type));
const docTitle = computed(
  () => ({ INVOICE: mode === "revise" ? "Revised invoice" : "Invoice", QUOTE: form.quoteKind === "estimate" ? "Estimate" : "Quote", RECEIPT: "Receipt", CREDIT_NOTE: "Credit note" })[docType.value]
);
const totals = computed(() => computeTotals(form.items, form));
const totalLabel = computed(
  () => ({ RECEIPT: "Total Paid", QUOTE: "Quoted Total", CREDIT_NOTE: "Total Credit", INVOICE: "Invoice Total" })[docType.value]
);
const nextNumberLabel = computed(() => {
  const c = counters.value[counterId(form.bizId, docType.value)];
  if (!c) return "Numbering not set up (Settings)";
  return `${formatNumber(c.prefix, c.next, c.pad)} (assigned on save)`;
});

const addItem = () => form.items.push({ desc: "", qty: 1, price: 0, taxable: true });

// --- preset services (per business); the line stays editable after it is added
const presets = ref([]);
const presetPick = ref("");
const presetGroups = computed(() =>
  PRESET_CATEGORIES.map((c) => ({
    ...c,
    items: presets.value.filter((p) => p.bizId === form.bizId && p.active !== false && p.category === c.value),
  })).filter((g) => g.items.length)
);
function addPreset() {
  const p = presets.value.find((x) => x.id === presetPick.value);
  presetPick.value = "";
  if (!p) return;
  // Price-by-size options use the size of the door already on the quote.
  const doorSize = form.items.find((i) => i.kind === "door" && i.size)?.size;
  addLines(presetToLines(p, pricing.value || {}, { size: doorSize }));
}

/** Append lines, replacing an empty trailing line. */
function addLines(lines) {
  const last = form.items[form.items.length - 1];
  if (last && !String(last.desc || "").trim() && !(Number(last.price) > 0)) form.items.pop();
  form.items.push(...lines);
}

// --- pricing settings, lead source and profit (internal)
const pricing = ref(null);
const costing = reactive({ leadSource: "", leadCost: 0, leadPlatformId: "", leadUrl: "", jobCosts: [] });

// --- customer (shared customer records; this business's list, or all for the owner)
const customers = ref([]);
const customer = ref(null);
const customerQuery = ref("");
const customerHits = computed(() => {
  const s = customerQuery.value.trim().toLowerCase();
  if (s.length < 2) return [];
  const digits = s.replace(/\D/g, "");
  return customers.value
    .filter((c) => !c.mergedInto)
    .filter((c) => [c.clientName, c.email, c.address, c.postalCode].join(" ").toLowerCase().includes(s) || (digits.length >= 3 && String(c.phone || "").replace(/\D/g, "").includes(digits)))
    .slice(0, 8);
});
function pickCustomer(c) {
  customer.value = c;
  customerQuery.value = "";
  form.billTo = { clientName: c.clientName || "", address: c.address || "", email: c.email || "", phone: c.phone || "" };
}
function clearCustomer() {
  customer.value = null;
}
async function loadCustomers() {
  const [mine, all] = await Promise.all([loadBusinessCustomers(form.bizId).catch(() => []), loadAllCustomers().catch(() => [])]);
  const map = new Map([...all, ...mine].map((c) => [c.id, c]));
  customers.value = [...map.values()];
  const wanted = params.get("customer");
  if (wanted && mode === "new") {
    const c = customers.value.find((x) => x.id === wanted);
    if (c) pickCustomer(c);
  }
}

/** The customer for a new document: picked, an existing match you confirm, or a new record. */
async function resolveCustomer() {
  if (mode !== "new") return source.value?.customerId || null;
  if (customer.value) return customer.value.id;
  const matches = findMatches(customers.value, form.billTo).filter((m) => m.reasons.includes("phone") || m.reasons.includes("email"));
  for (const m of matches) {
    if (confirm(`${m.customer.clientName} is already a customer (same ${m.reasons.join(", ")}). Use that customer?`)) return m.customer.id;
  }
  return createCustomer(form.billTo, form.bizId);
}
async function loadPricingFor(bizId, keepCosting = false) {
  pricing.value = await loadPricing(bizId).catch(() => null);
  if (!keepCosting && pricing.value) {
    costing.jobCosts = (pricing.value.jobCosts || []).map((j) => ({ ...j }));
    costing.leadCost = costing.leadSource ? pricing.value.leadCosts?.[costing.leadSource] ?? 0 : 0;
  }
}
function onLeadSource() {
  costing.leadCost = pricing.value?.leadCosts?.[costing.leadSource] ?? 0;
}
const profit = computed(() =>
  computeProfit({
    lines: form.items,
    discount: totals.value.discount,
    leadCost: costing.leadCost,
    jobCosts: costing.jobCosts,
    floor: pricing.value?.profitFloorPerDoor ?? 0,
  })
);

// --- Oil change, one-off parts, labour (by feature; costs stay internal)
const auto = reactive({ panel: "", oilCost: null, filterCost: null, oilPrice: null, ecoFee: null, partDesc: "", vehicle: "", partNumber: "", supplier: "", partCost: null, partQty: 1, partPrice: null, hours: 1, rate: null });
const blank = (v) => v === null || v === undefined || v === "";
function resetAuto() {
  const o = pricing.value?.oil || {};
  Object.assign(auto, { oilCost: o.oilCost ?? null, filterCost: o.filterCost ?? 20, oilPrice: null, ecoFee: o.ecoFee ?? null, partDesc: "", vehicle: "", partNumber: "", supplier: "", partCost: null, partQty: 1, partPrice: null, hours: 1, rate: pricing.value?.labourRate ?? null });
}
watch(() => auto.panel, (v, old) => v && v !== old && resetAuto());
const oilSuggested = computed(() => oilChangePrice(pricing.value, { oilCost: blank(auto.oilCost) ? undefined : auto.oilCost, filterCost: blank(auto.filterCost) ? undefined : auto.filterCost }));
const partSuggested = computed(() => partPriceFromCost(auto.partCost, pricing.value));
function addOilChange() {
  addLines(oilChangeLines(pricing.value, {
    oilCost: blank(auto.oilCost) ? undefined : auto.oilCost,
    filterCost: blank(auto.filterCost) ? undefined : auto.filterCost,
    price: blank(auto.oilPrice) ? undefined : auto.oilPrice,
    ecoFee: blank(auto.ecoFee) ? 0 : auto.ecoFee,
  }));
  auto.panel = "";
}
function addPart() {
  if (!String(auto.partDesc).trim()) return (errorText.value = "Enter the part description.");
  addLines([partLine(pricing.value, {
    description: auto.partDesc,
    vehicle: auto.vehicle,
    partNumber: auto.partNumber,
    supplier: auto.supplier,
    cost: auto.partCost,
    qty: auto.partQty,
    price: blank(auto.partPrice) ? undefined : auto.partPrice,
  })]);
  auto.panel = "";
}
function addLabour() {
  addLines([labourLine(pricing.value, { hours: auto.hours, rate: blank(auto.rate) ? undefined : auto.rate })]);
  auto.panel = "";
}
// What the customer will see when labour is folded into the part prices.
const foldPreview = computed(() => (form.labourShown ? { lines: form.items, error: "" } : foldLabour(form.items)));

// --- custom size door: price = supplier cost + markup, rounded up (override allowed)
const custom = reactive({ open: false, wFt: 8, wIn: 0, hFt: 7, hIn: 0, cost: null, override: null, lowHeadroom: false, highLift: false, verticalLift: false });
const customSize = computed(() => sizeLabel(custom.wFt, custom.wIn, custom.hFt, custom.hIn));
const customSuggested = computed(() => (pricing.value ? doorPriceFromCost(custom.cost, pricing.value) : null));
const customError = ref("");
function addCustomDoor() {
  customError.value = "";
  const widthFt = (Number(custom.wFt) || 0) + (Number(custom.wIn) || 0) / 12;
  const max = Number(pricing.value?.maxDoorWidthFt || 0);
  if (!(widthFt > 0) || !(Number(custom.hFt) > 0)) return (customError.value = "Enter the width and height.");
  if (max && widthFt > max) return (customError.value = `Maximum width is ${max} ft.`);
  if (Number(custom.wIn) > 11 || Number(custom.hIn) > 11) return (customError.value = "Inches must be 0 to 11.");
  const price = custom.override !== null && custom.override !== "" ? Number(custom.override) : customSuggested.value;
  const lines = doorPackageLines({ size: customSize.value, price, cost: custom.cost }, pricing.value);
  const extras = [
    ["lowHeadroom", "low headroom"],
    ["highLift", "high lift"],
    ["verticalLift", "vertical lift"],
  ];
  for (const [key, name] of extras) {
    if (!custom[key]) continue;
    const pr = presets.value.find((x) => x.bizId === form.bizId && x.active !== false && x.name.toLowerCase().includes(name));
    lines.push(...(pr ? presetToLines(pr, pricing.value, { size: customSize.value }) : [{ desc: name[0].toUpperCase() + name.slice(1), qty: 1, price: 0, priceMissing: true, taxable: true, kind: "option", cost: null }]));
  }
  addLines(lines);
  Object.assign(custom, { open: false, cost: null, override: null, lowHeadroom: false, highLift: false, verticalLift: false });
}
const removeItem = (index) => form.items.length > 1 && form.items.splice(index, 1);

onMounted(async () => {
  try {
    const [ctr, pre] = await Promise.all([loadCounters(form.bizId), loadPresets(form.bizId).catch(() => [])]);
    counters.value = ctr;
    presets.value = pre;
    await loadPricingFor(form.bizId, mode === "revise");
    if (mode === "new") form.depositPct = Number(business.value.defaultDepositPct) || 0;
    if (mode !== "new") await loadSource(creditFor || replaces);
    else await loadCustomers();
  } catch (e) {
    loadError.value = e.message;
  }
  initPlaces();
});

async function loadSource(id) {
  const d = await getDocumentFull(id);
  if (!d) throw new Error("Original invoice not found.");
  if (d.bizId !== form.bizId) throw new Error(`${d.number} belongs to another business.`);
  if (d.legacy) throw new Error("Old records can be credited or revised after the data cleanup phase.");
  if (d.type !== "INVOICE") throw new Error(`${d.number} is not an invoice.`);
  if (d.status === "void") throw new Error(`${d.number} is void.`);
  source.value = d;
  if (d.vehicle) form.vehicle = { description: "", vin: "", odometer: "", ...d.vehicle };
  form.billTo = { clientName: d.billTo.clientName || "", address: d.billTo.address || "", email: d.billTo.email || "", phone: d.billTo.phone || "" };
  form.hstEnabled = (d.hstRate ?? 0.13) > 0;
  form.notes = mode === "credit" ? "" : d.notes || "";
  if (mode === "revise") {
    form.items = d.items.map((i, n) => ({ ...i, ...(d.costing?.lines?.[n] || {}) }));
    if (d.costing) {
      costing.leadSource = d.costing.leadSource || "";
      costing.leadCost = d.costing.leadCost || 0;
      costing.jobCosts = (d.costing.jobCosts || []).map((j) => ({ ...j }));
    }
    form.dueDate = d.dueDate || "";
    form.depositPct = d.depositPct || 0;
    form.promoLabel = d.promoLabel || "";
    form.discountType = d.discountType || "fixed";
    form.discountValue = d.discountInput ?? d.discountValue ?? 0;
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
  if (!form.billTo.clientName.trim()) return "Client name is required.";
  if (form.billTo.email && !emailRegex.test(form.billTo.email)) return "Please enter a valid email address.";
  if (!form.billTo.phone) return "Phone number is required.";
  if (!phoneRegex.test(form.billTo.phone)) return "Phone format must be (905) 000-0000.";
  if (!form.items.some((i) => String(i.desc).trim())) return "Please add at least one service or part.";
  if (!(totals.value.total > 0)) return "The total must be more than $0.";
  if (mode !== "new" && !form.reason.trim()) return "Please enter a reason.";
  const missing = form.items.filter((i) => i.priceMissing).map((i) => i.desc);
  if (missing.length) return `Set the price for: ${missing.join(", ")}.`;
  if (!form.labourShown && foldPreview.value.error) return foldPreview.value.error;
  if (mode === "credit" && source.value && totals.value.total > source.value.total - (source.value.creditTotal || 0) + 0.004) {
    return "The credit is larger than the invoice.";
  }
  if (!counters.value[counterId(form.bizId, docType.value)]) return "Numbering is not set up yet for this business: open Numbering.";
  return "";
}

async function save() {
  errorText.value = validate();
  if (errorText.value) return;
  saving.value = true;
  try {
    // Labour folded into part prices when the customer should not see it.
    const finalItems = foldPreview.value.lines;
    // Always confirm which business the document is issued as.
    if (!confirm(`Issue this ${docTitle.value.toLowerCase()} as ${business.value.name}?`)) {
      saving.value = false;
      return;
    }
    const customerId = await resolveCustomer();
    const { id } = await createDocument({
      ...form,
      customerId,
      items: finalItems,
      type: docType.value,
      revisesDocId: mode === "credit" ? creditFor : null,
      creditReason: mode === "credit" ? form.reason : "",
      replacesDocId: mode === "revise" ? replaces : null,
      replaceReason: mode === "revise" ? form.reason : "",
      vehicle: features.value.vehicleFields ? form.vehicle : null,
      costing:
        mode === "credit" || !pricing.value
          ? null
          : {
              ...costing,
              lines: finalItems.map((i) => ({ cost: i.cost, kind: i.kind, size: i.size, supplier: i.supplier, partNumber: i.partNumber, labourIncluded: i.labourIncluded })),
              labourShown: form.labourShown,
              profitFloorPerDoor: pricing.value.profitFloorPerDoor,
              summary: profit.value,
            },
    });

    if (mode === "new" && form.payNowAmount > 0 && (docType.value === "INVOICE" || docType.value === "QUOTE")) {
      await recordPayment(id, { date: form.issueDate, amount: form.payNowAmount, tip: 0, method: form.payNowMethod, note: "Received at issue" });
    }

    // Archive the issued PDF (private Storage) and give a local copy, as before.
    const full = await getDocumentFull(id);
    const pdf = await buildDocumentPdf({ business: { id: full.bizId, ...business.value }, d: full, payments: full.payments, creditNotes: full.creditNotes });
    await storePdf({ collectionName: "documents", id, bizId: full.bizId, type: full.type, number: full.number, currentVersion: 0, blob: pdfBlob(pdf) });
    pdf.save(`${full.number}.pdf`);

    window.location.href = link(`documents/${id}/`);
  } catch (e) {
    console.error(e);
    errorText.value = e.message || "Could not save.";
    saving.value = false;
  }
}
</script>

<!-- Styles: shared admin styles in admin/AdminGate.vue (moved from here unchanged, so every admin screen can reuse them). -->

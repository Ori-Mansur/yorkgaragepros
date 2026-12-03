// Sample data for the local admin test harness (made-up, never deployed).
const Y = new Date().getFullYear();
const d = (m, day) => `${Y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
const ts = { toMillis: () => Date.now(), toDate: () => new Date() };
const bill = (bizId, clientName, phone, address) => ({ bizId, clientName, phone, email: `${clientName.split(" ")[0].toLowerCase()}@example.com`, address, postalCode: "L3X 1A1" });
const items = (desc, price) => [{ desc, qty: 1, price, taxable: true }];

const docs = {
  "documents/inv1": { bizId: "ygp", type: "INVOICE", number: "INV-1043", status: "partially_paid", issueDate: d(3, 12), items: items("16x8 garage door, installed", 2050), subtotal: 2050, hst: 266.5, total: 2316.5, amountPaid: 900, creditTotal: 0, balance: 1416.5, discountValue: 0, customerId: "c1", installDate: d(3, 20), warrantyEndDate: d(12, 20), createdAt: ts },
  "documents/inv1/private/billTo": bill("ygp", "Matthew Smith-Johnston", "(905) 555-1234", "1234 Long Street Name Boulevard, Newmarket, ON L3X 1A1"),
  "documents/inv1/private/costing": { bizId: "ygp", leadSource: "HomeStars", leadCost: 50, leadPlatformId: "HS-889123", jobCosts: [{ label: "Trailer / delivery", amount: 50, per: "job", categoryCode: "8910" }, { label: "Disposal", amount: 10, per: "door" }], lines: [{ cost: 1420, kind: "door" }], partner: { name: "Alex Partner", pct: 50 }, summary: { goodsCost: 1420, jobCostTotal: 60, profit: 520, leadCost: 50, doors: 1 } },
  "documents/rcp1": { bizId: "ygp", type: "RECEIPT", number: "RCP-1101", status: "paid", issueDate: d(5, 2), items: items("Torsion spring replacement", 325), subtotal: 325, hst: 42.25, total: 367.25, amountPaid: 367.25, balance: 0, discountValue: 0, paymentMethod: "E-Transfer", installDate: d(5, 2), warrantyEndDate: d(12, 31), createdAt: ts },
  "documents/rcp1/private/billTo": bill("ygp", "Jane Doe", "(416) 555-0000", "9 Oak Ave, Aurora, ON L4G 1A1"),
  "documents/qte1": { bizId: "ygp", type: "QUOTE", number: "QTE-1050", status: "open", quoteKind: "estimate", issueDate: d(6, 1), items: items("9x7 garage door, installed", 1350), subtotal: 1350, hst: 175.5, total: 1525.5, amountPaid: 0, depositPct: 40, discountValue: 0, createdAt: ts },
  "documents/qte1/private/billTo": bill("ygp", "Priya Raman", "(647) 555-7777", "77 Maple Cres, Richmond Hill, ON L4C 1A1"),
  "documents/cm1": { bizId: "carmatcher", type: "INVOICE", number: "0000047", status: "unpaid", issueDate: d(4, 9), items: items("Front brake pads - 2014 Honda Civic (Part # BP-123)", 180), subtotal: 180, hst: 23.4, total: 203.4, amountPaid: 0, balance: 203.4, discountValue: 0, vehicle: { description: "2014 Honda Civic", vin: "2HGFB2F50EH000000", odometer: "142000" }, createdAt: ts },
  "documents/cm1/private/billTo": bill("carmatcher", "Kevin Liu", "(905) 555-4444", "5 King St, Markham, ON L3R 1A1"),
};

export const SAMPLE = {
  "admins/partner@example.com": { allBusinesses: false, businesses: ["ygp"] },
  "businesses/ygp": {
    name: "York Garage Pros", legalName: "York Garage Pros", slug: "ygp", hstNumber: "72148 0762 RT0001", phone: "(905) 960-9947", email: "info@example.com",
    replyTo: "owner@example.com", emailFromAddress: "owner@example.com", emailFromName: "York Garage Pros", website: "yorkgaragepros.com", address: "Newmarket, ON",
    colorPrimary: "#f59e0b", colorDark: "#1e293b", prefixes: { INVOICE: "INV", QUOTE: "QTE", RECEIPT: "RCP", CREDIT_NOTE: "CN" }, numberPad: { INVOICE: 0, QUOTE: 0, RECEIPT: 0, CREDIT_NOTE: 0 },
    features: { doorPackages: true, perDoorProfitWarning: true }, ownsLegacyRecords: true, active: true, sort: 1, defaultNotes: "1-year warranty on parts and labour", defaultDepositPct: 40,
    warrantyMonths: 12, warrantyText: "1 year parts and labour", partners: [{ name: "Alex Partner", defaultPct: 50 }],
    googleReviewUrl: "https://g.page/r/example/review", homestarsUrl: "https://homestars.com/profile/example",
  },
  "businesses/carmatcher": {
    name: "The Car Matcher", legalName: "The Car Matcher", slug: "carmatcher", hstNumber: "72148 0762 RT0001", replyTo: "owner@example.com", emailFromAddress: "owner@example.com",
    colorPrimary: "#2563eb", colorDark: "#0f172a", prefixes: { INVOICE: "", QUOTE: "", RECEIPT: "", CREDIT_NOTE: "" }, numberPad: { INVOICE: 7, QUOTE: 7, RECEIPT: 7, CREDIT_NOTE: 7 },
    features: { vehicleFields: true, customParts: true, oilChange: true, labour: true }, ownsLegacyRecords: false, active: true, sort: 2, partners: [],
  },
  "settings/pricing_ygp": { bizId: "ygp", supplier: "Supplier", doorMarkup: 750, roundTo: 50, maxDoorWidthFt: 19.5, profitFloorPerDoor: 500, doorLineTemplate: "{size} garage door, installed", includedLines: ["Insulation", "Hardware kit"], delivery: { desc: "Delivery and removal of old door", price: 150 }, jobCosts: [{ label: "Trailer / delivery", amount: 50, per: "job" }, { label: "Disposal", amount: 10, per: "door" }], leadCosts: { HomeStars: 50 } },
  "settings/pricing_carmatcher": { bizId: "carmatcher", partsMarkup: { type: "percent", value: 30 }, partsRoundTo: 1, labourRate: 90, oil: { supplier: "Costco", oilCost: 38.99, filterCost: 20, markup: 40, roundTo: 5, ecoFee: 1.2 }, jobCosts: [] },
  "settings/email": { smtpAccount: "owner@example.com" },
  "counters/ygp_INVOICE": { bizId: "ygp", type: "INVOICE", prefix: "INV", pad: 0, next: 1044 },
  "counters/ygp_RECEIPT": { bizId: "ygp", type: "RECEIPT", prefix: "RCP", pad: 0, next: 1102 },
  "presets/ygp-door-16x8": { bizId: "ygp", kind: "door", size: "16x8", name: "16x8 garage door package", price: 2050, cost: 1420, supplier: "Supplier", costUpdatedAtISO: `${Y}-01-05T00:00:00Z`, taxable: true, category: "door", active: true },
  "presets/ygp-option-window": { bizId: "ygp", kind: "item", name: "14x40 window", description: "14x40 window (any glass type, inserts included)", price: 100, cost: 95, taxable: true, category: "option", active: true },
  "presets/ygp-repair-spring": { bizId: "ygp", kind: "item", name: "Spring replacement", price: 325, cost: null, taxable: true, category: "repair", active: true },
  ...docs,
  "payments/p1": { bizId: "ygp", kind: "payment", docId: "inv1", invoiceId: "inv1", docNumber: "INV-1043", receiptNumber: "RCP-1100", date: d(3, 12), amount: 900, tip: 0, method: "E-Transfer", note: "Deposit", voided: false, paidToDate: 900, balanceAfter: 1416.5 },
  "payments/p2": { bizId: "ygp", kind: "sale", docId: "rcp1", invoiceId: "rcp1", docNumber: "RCP-1101", receiptNumber: "RCP-1101", date: d(5, 2), amount: 367.25, tip: 0, method: "E-Transfer", voided: false },
  "customers/c1": { clientName: "Matthew Smith-Johnston", phone: "(905) 555-1234", email: "matthew@example.com", address: "1234 Long Street Name Boulevard, Newmarket, ON L3X 1A1", postalCode: "L3X 1A1", phoneKey: "9055551234", emailKey: "matthew@example.com", addressKey: "1234 long street name boulevard", bizIds: ["ygp"], mergedInto: null, notes: "Gate code 1234" },
  "customers/c1/byBusiness/ygp": { bizId: "ygp", customerId: "c1", docIds: ["inv1"], lastPurchaseDate: d(3, 12), leadSource: "HomeStars", leadPlatformId: "HS-889123", review: { requested: true, requestedAt: d(3, 21), requestedVia: "Text" }, consent: { type: "none" }, smsOptIn: true },
  "customers/c2": { clientName: "Jane Doe", phone: "(416) 555-0000", email: "jane@example.com", address: "9 Oak Ave, Aurora, ON L4G 1A1", postalCode: "L4G 1A1", phoneKey: "4165550000", bizIds: ["ygp"], mergedInto: null },
  "customers/c2/byBusiness/ygp": { bizId: "ygp", customerId: "c2", docIds: ["rcp1"], lastPurchaseDate: d(5, 2), leadSource: "Google", review: { left: true, platform: "Google", leftAt: d(5, 4) }, consent: { type: "express", expressAt: d(5, 2), expressHow: "Form" } },
  "expenses/e1": { bizId: "ygp", date: d(3, 10), vendor: "Supplier Door Co. Distribution Centre", subtotal: 1450, hst: 188.5, total: 1638.5, category: "Purchases / materials (cost of goods sold)", categoryCode: "8320", paymentMethod: "Credit Card", jobId: "inv1", jobNumber: "INV-1043", businessPct: 100, voided: false, receiptPath: "docs/ygp/receipts/e1/r.jpg" },
  "expenses/e2": { bizId: "ygp", date: d(4, 2), vendor: "Home Depot", subtotal: 200, hst: 26, total: 226, category: "Tools and equipment (capital cost allowance)", categoryCode: "9936", paymentMethod: "Debit", jobId: null, businessPct: 60, note: "Drill + personal items", voided: false },
  "expenses/e3": { bizId: "ygp", date: d(3, 14), vendor: "Joe Helper", subtotal: 550, hst: 0, total: 550, category: "Subcontracts", categoryCode: "8360", jobId: "inv1", jobNumber: "INV-1043", subcontractorId: "s1", subcontractorName: "Joe Helper", businessPct: 100, voided: false },
  "expenses/e4": { bizId: "carmatcher", date: d(4, 8), vendor: "RockAuto", subtotal: 120, hst: 15.6, total: 135.6, category: "Purchases / materials (cost of goods sold)", jobId: "cm1", jobNumber: "0000047", businessPct: 100, voided: false },
  "expenses/e5": { bizId: "ygp", date: d(3, 20), vendor: "U-Haul", subtotal: 65, hst: 8.45, total: 73.45, category: "Rent (incl. equipment and truck rental)", categoryCode: "8910", jobId: "inv1", jobNumber: "INV-1043", businessPct: 100, voided: false },
  "backups/2026-12-03T08-30-00Z": { id: "2026-12-03T08-30-00Z", date: "2026-12-03", trigger: "schedule", status: "ok", startedAtISO: "2026-12-03T08:30:00.000Z", finishedAtISO: "2026-12-03T08:34:10.000Z", totalBytes: 155612000, files: { count: 236, bytes: 155400000, newCount: 2, newBytes: 410000 }, firestore: { files: 4, bytes: 212000 }, r2: { ok: true, newCount: 2 }, keepAs: ["daily", "monthly"] },
  "backups/2026-12-02T08-30-00Z": { id: "2026-12-02T08-30-00Z", date: "2026-12-02", trigger: "schedule", status: "partial", startedAtISO: "2026-12-02T08:30:00.000Z", totalBytes: 155190000, files: { count: 234, bytes: 154990000, newCount: 0, newBytes: 0 }, r2: { ok: false, error: "R2 put blobs/9f2c: HTTP 503 SlowDown (a very long error message to check that the layout wraps on a phone screen)" }, keepAs: ["daily"] },
  "backups/2026-12-01T08-30-00Z": { id: "2026-12-01T08-30-00Z", date: "2026-12-01", trigger: "manual", status: "failed", startedAtISO: "2026-12-01T08:30:00.000Z", error: "PERMISSION_DENIED: export not allowed", keepAs: [] },
  "backups/_state": { backup: null, restoreTest: null, lastRestoreTest: { backupId: "2026-12-03T08-30-00Z", status: "ok", ok: true, finishedAtISO: "2026-12-03T09:02:00.000Z", checks: [{"name":"Database restored","ok":true,"detail":"412 documents in 18 collections match"},{"name":"Files in the Google copy","ok":true,"detail":"236 files (148.2 MB)"},{"name":"Files in the R2 copy","ok":true,"detail":"236 files"},{"name":"Database export in the R2 copy","ok":true,"detail":"4 files"},{"name":"Sample files restored and checked","ok":true,"detail":"10 of 10 identical"},{"name":"Sample file read back from R2","ok":true,"detail":"docs/ygp/receipts/e1/r.jpg"}] } },
  "vehicles/v1": { name: "Work van", vin: "1FTYR2CM5KKA00000", plate: "ABCD 123", year: "2019", make: "Ford", model: "Transit", trim: "", active: true },
  "vehicles/v2": { name: "Car", plate: "WXYZ 987", year: "2021", make: "Honda", model: "Civic", active: true },
  [`vehicleYears/v1_${Y}`]: { vehicleId: "v1", year: Y, startOdometer: 50000, endOdometer: 70000, estimateRate: 0.72 },
  "mileage/m1": { bizId: "ygp", vehicleId: "v1", vehicleName: "Work van", date: d(3, 20), from: "Home", to: "1234 Long Street Name Boulevard, Newmarket", km: 42.5, purpose: "Install 16x8 door", jobId: "inv1", jobNumber: "INV-1043", isBusiness: true, voided: false },
  "mileage/m2": { bizId: "ygp", vehicleId: "v1", vehicleName: "Work van", date: d(4, 2), from: "Home", to: "Home Depot", km: 18, purpose: "Supplier run", jobId: null, isBusiness: true, voided: false },
  "mileage/m3": { bizId: "carmatcher", vehicleId: "v1", vehicleName: "Work van", date: d(4, 9), from: "Home", to: "Auction", km: 120, purpose: "Pick up car", jobId: null, isBusiness: true, voided: false },
  "mileage/m4": { bizId: "ygp", vehicleId: "v1", vehicleName: "Work van", date: d(4, 10), from: "Home", to: "Cottage", km: 300, purpose: "Personal", jobId: null, isBusiness: false, voided: false },
  "subcontractors/s1": { bizId: "ygp", name: "Joe Helper", businessNumber: "123456789RT0001", phone: "(905) 555-2222", email: "joe@example.com", address: "1 Helper Rd, Newmarket", active: true },
  "partnerPayouts/po1": { bizId: "ygp", partnerName: "Alex Partner", date: d(4, 1), amount: 100, method: "E-Transfer", jobId: "inv1", jobNumber: "INV-1043", note: "", voided: false },
  // Customer link of inv1 (made-up token) and what the customer did with it.
  "publicLinks/HarnessToken00000000000000000000": { docId: "inv1", bizId: "ygp", type: "INVOICE", number: "INV-1043", hasPostal: true, openCount: 3, firstOpenedAtISO: `${Y}-03-12T18:02:00Z`, lastOpenedAtISO: `${Y}-03-14T09:15:00Z`, counts: { open: 3, unlock_ok: 1, pdf: 1 } },
  "publicLinks/HarnessToken00000000000000000000/events/ev1": { type: "open", bizId: "ygp", docId: "inv1", linkDocId: "inv1", atISO: `${Y}-03-12T18:02:00Z`, device: "phone", os: "iOS", browser: "Safari", bot: false },
  "publicLinks/HarnessToken00000000000000000000/events/ev2": { type: "unlock_ok", bizId: "ygp", docId: "inv1", linkDocId: "inv1", atISO: `${Y}-03-12T18:03:00Z`, device: "phone", os: "iOS", browser: "Safari", bot: false },
  "publicLinks/HarnessToken00000000000000000000/events/ev3": { type: "pdf", bizId: "ygp", docId: "inv1", linkDocId: "inv1", atISO: `${Y}-03-12T18:04:00Z`, device: "phone", os: "iOS", browser: "Safari", bot: false },
  "publicLinks/HarnessToken00000000000000000000/events/ev4": { type: "open", bizId: "ygp", docId: "inv1", linkDocId: "inv1", atISO: `${Y}-03-14T09:15:00Z`, device: "computer", os: "Windows", browser: "Chrome", bot: false },
  "sendLog/sl1": { channel: "email", kind: "transactional", bizId: "ygp", docId: "inv1", number: "INV-1043", to: "matthew@example.com", pdfVersion: 1, mailId: "mail1", linkToken: "HarnessToken00000000000000000000", sentAtISO: `${Y}-03-12T18:00:00Z`, sentByEmail: "orimansur@gmail.com" },
  "sendLog/sl2": { channel: "sms", kind: "transactional", bizId: "ygp", docId: "inv1", number: "INV-1043", to: "+19055551234", text: "Hi Matthew, here is your invoice", pdfVersion: 1, status: "sent", error: "", sentAtISO: `${Y}-03-12T18:00:30Z`, sentByEmail: "orimansur@gmail.com" },
  "auditLog/a1": { bizId: "ygp", relatedDocId: "inv1", collection: "documents", action: "update", byEmail: "orimansur@gmail.com", eventTime: `${Y}-03-12T10:00:00Z`, changes: { status: { from: "unpaid", to: "partially_paid" } } },
};

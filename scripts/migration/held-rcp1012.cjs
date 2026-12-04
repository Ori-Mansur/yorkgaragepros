// Phase 8 held decision (owner, 2026-12-04): RCP-1012.
//  - k4sS6W (discount label "Local customer discount") is the real RCP-1012: converted
//    with the totals on its PDF, plus its sale payment ($282.50, E-Transfer).
//  - bbHzrc (label "Local customer"), its identical twin: converted, then void
//    "Duplicate (data cleanup)". Nothing deleted.
//   node scripts/migration/held-rcp1012.cjs [--apply]
const fs = require("node:fs");
const path = require("node:path");
const { FieldValue } = require("@google-cloud/firestore");
const { db } = require("./lib/live.cjs");
const { Batch, enc, dec, ownerUidFrom, round2, contactData, pdfFingerprint, ROOT } = require("./lib/apply.cjs");

const BIZ = "ygp";
const APPLY = process.argv.includes("--apply");
const KEEP = "k4sS6WgMycRXov2hVuVu";
const VOID = "bbHzrciKe0osuOkMQVeQ";
const REASON = "Duplicate (data cleanup)";
const METHODS = { "E-TRANSFER": "E-Transfer", CASH: "Cash" };

(async () => {
  const orig = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots/before-phase8/firestore.json"), "utf8"));
  const audit = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/ygp/audit.json"), "utf8"));
  const b = new Batch("rcp1012", ownerUidFrom(orig));
  const rows = [KEEP, VOID].map((id) => ({ ...audit.rows.find((r) => r.id === id), raw: orig[`documents/${id}`] }));
  for (const r of rows) {
    const live = await db().doc(`documents/${r.id}`).get();
    if (JSON.stringify(enc(live.data())) !== JSON.stringify(r.raw)) throw new Error(`${r.id} changed since the audit.`);
    if (r.raw.bizId || r.number !== "RCP-1012" || r.problems.length || round2(r.saved.total) !== 282.5) throw new Error(`${r.id} is not an unconverted, PDF-matching RCP-1012 for $282.50.`);
  }
  if (rows[0].raw.promoLabel !== "Local customer discount" || rows[1].raw.promoLabel !== "Local customer") throw new Error("Discount labels are not as expected.");

  const contact = contactData({ clientName: rows[0].raw.clientName, address: rows[0].raw.address, email: rows[0].raw.email, phone: rows[0].raw.phone });
  const existing = (await db().collection("customers").get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !c.mergedInto);
  const match = existing.find((c) => (contact.emailKey && c.emailKey === contact.emailKey) || (contact.phoneKey && c.phoneKey === contact.phoneKey));
  if (match) throw new Error(`An existing customer matches (${match.clientName}); stopping so the link can be checked.`);
  const custId = db().collection("customers").doc().id;
  b.create(`customers/${custId}`, { ...contact, notes: "", bizIds: [BIZ], mergedInto: null, importedFrom: { system: "Old invoice creator", note: "Customer of the old York Garage Pros records" } }, dec(rows[0].raw.createdAt));
  b.create(`customers/${custId}/byBusiness/${BIZ}`, { bizId: BIZ, customerId: custId, docIds: rows.map((r) => r.id), lastPurchaseDate: rows[0].issueDate });

  const payId = db().collection("payments").doc().id;
  for (const r of rows) {
    const s = r.saved;
    const isKeep = r.id === KEEP;
    const method = METHODS[String(s.paidVia).toUpperCase()];
    if (!method) throw new Error(`Unknown payment method ${s.paidVia}`);
    const data = {
      bizId: BIZ,
      seq: 1012,
      status: isKeep ? "paid" : "void",
      validUntil: "",
      quoteKind: null,
      depositPct: 0,
      items: r.pdf.items.map((it) => ({ desc: it.desc, qty: it.qty, price: round2(it.price), taxable: s.hstShown })),
      presetIds: [],
      discountType: "fixed",
      discountInput: s.discount,
      discountValue: s.discount,
      subtotal: s.subtotal,
      taxableSubtotal: s.hstShown ? s.subtotal : 0,
      hstRate: s.hstShown ? 0.13 : 0,
      hst: s.hst,
      total: s.total,
      amountPaid: s.total,
      creditTotal: 0,
      balance: 0,
      notes: r.pdf.notes.join("\n"),
      paymentMethod: method,
      vehicle: null,
      customerId: custId,
      jobId: null,
      revisesDocId: null,
      revisesNumber: null,
      replacesDocId: null,
      replacesNumber: null,
      creditReason: null,
      salePaymentId: isKeep ? payId : null,
      pdfVersion: 1,
      originalPdfPath: r.raw.storagePath,
      importedFrom: { system: "Old invoice creator", note: isKeep ? "converted with the totals printed on its PDF; the real RCP-1012 (owner's decision)" : `converted with the totals printed on its PDF; duplicate of RCP-1012 ${KEEP.slice(0, 6)}` },
      ...(isKeep ? {} : { voidReason: REASON, voidedAt: FieldValue.serverTimestamp() }),
    };
    data.pdfFingerprint = pdfFingerprint(data);
    b.update(`documents/${r.id}`, data);
    b.create(`documents/${r.id}/private/billTo`, { clientName: contact.clientName, address: contact.address, postalCode: contact.postalCode, email: contact.email, phone: contact.phone, bizId: BIZ });
    if (isKeep) {
      b.create(`payments/${payId}`, {
        kind: "sale",
        docId: r.id,
        invoiceId: r.id,
        quoteId: null,
        bizId: BIZ,
        docNumber: r.number,
        receiptNumber: r.number,
        date: r.issueDate,
        amount: s.total,
        tip: 0,
        method,
        note: "",
        voided: false,
        paidToDate: s.total,
        balanceAfter: 0,
        pdfVersion: 0,
        storagePath: null,
        importedFrom: { system: "Old invoice creator", note: `sales receipt ${r.number}` },
      });
    }
  }
  console.log(JSON.stringify({ batchId: b.id, ...b.summary(), keep: `${KEEP.slice(0, 6)} (${rows[0].raw.promoLabel})`, void: `${VOID.slice(0, 6)} (${rows[1].raw.promoLabel})` }, null, 1));
  if (!APPLY) return console.log("Summary only. Add --apply to write.");
  const m = await b.apply();
  console.log(`Applied ${m.batchId}: ${m.created.length} created, ${m.updated.length} updated.`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

// Phase 8 held decision (owner, 2026-12-04): INV-1005.
//  - IySHBR is the real INV-1005: converted with the totals on its PDF.
//  - 6ieIuE and 7vm3mD: converted, then void "Duplicate (data cleanup)". Nothing deleted.
//  - ONE payment on IySHBR: $1,375 deposit, 2026-11-16, next RCP number. Balance $2,128.00.
//   node scripts/migration/held-inv1005.cjs           -> summary only
//   node scripts/migration/held-inv1005.cjs --apply   -> write (one batch)
const fs = require("node:fs");
const path = require("node:path");
const { FieldValue } = require("@google-cloud/firestore");
const { db } = require("./lib/live.cjs");
const { Batch, enc, dec, ownerUidFrom, round2, contactData, invoiceStatus, pdfFingerprint, ROOT } = require("./lib/apply.cjs");

const BIZ = "ygp";
const APPLY = process.argv.includes("--apply");
const KEEP = "IySHBRhddj3pAS4Mh226";
const VOID = ["6ieIuEa99BipvvcVvO5C", "7vm3mD12z4WYuXXcrLPU"];
const VOID_REASON = "Duplicate (data cleanup)";
const DEPOSIT = { amount: 1375, date: "2026-11-16" };

(async () => {
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots/before-phase8/firestore.json"), "utf8"));
  const audit = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/ygp/audit.json"), "utf8"));
  const b = new Batch("inv1005", ownerUidFrom(snap));
  const rows = [KEEP, ...VOID].map((id) => ({ ...audit.rows.find((r) => r.id === id), raw: snap[`documents/${id}`] }));

  // Unchanged since the audit, still old records, all INV-1005 for the same customer.
  for (const r of rows) {
    const live = await db().doc(`documents/${r.id}`).get();
    if (JSON.stringify(enc(live.data())) !== JSON.stringify(r.raw)) throw new Error(`${r.id} changed since the audit.`);
    if (r.raw.bizId || r.number !== "INV-1005" || r.problems.length) throw new Error(`${r.id} is not an unconverted, PDF-matching INV-1005.`);
  }
  const keep = rows[0];
  if (round2(keep.saved.total) !== 3503) throw new Error("Kept invoice total is not $3,503.00");
  const pdfTxt = fs.readFileSync(path.join(ROOT, "migration-data/ygp/pdfs", `${KEEP}.txt`), "utf8");
  if (!/Less Deposit: -\$1375\.00/.test(pdfTxt) || !/BALANCE DUE \$2128\.00/.test(pdfTxt)) throw new Error("Kept PDF does not show the $1,375 deposit / $2,128 balance.");

  // Receipt number: the next one in the York Garage Pros RECEIPT sequence, as the app would take it.
  const cRef = db().doc(`counters/${BIZ}_RECEIPT`);
  const counter = (await cRef.get()).data();
  if (counter.prefix !== "RCP" || !(counter.next >= 1013)) throw new Error(`Unexpected RECEIPT counter ${counter.prefix}-${counter.next}.`);
  const receiptNumber = `RCP-${counter.next}`;
  const [usedPay, usedDoc] = await Promise.all([
    db().collection("payments").where("receiptNumber", "==", receiptNumber).get(),
    db().collection("documents").where("number", "==", receiptNumber).get(),
  ]);
  if (!usedPay.empty || !usedDoc.empty) throw new Error(`${receiptNumber} is already used.`);

  // Customer: exact phone/email match to an existing customer, otherwise new.
  const contact = contactData({ clientName: keep.raw.clientName, address: keep.raw.address, email: keep.raw.email, phone: keep.raw.phone });
  const existing = (await db().collection("customers").get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !c.mergedInto);
  const match = existing.find((c) => (contact.emailKey && c.emailKey === contact.emailKey) || (contact.phoneKey && c.phoneKey === contact.phoneKey));
  if (match) throw new Error(`An existing customer matches (${match.clientName}); stopping so the link can be checked.`);
  const custId = db().collection("customers").doc().id;
  b.create(`customers/${custId}`, { ...contact, notes: "", bizIds: [BIZ], mergedInto: null, importedFrom: { system: "Old invoice creator", note: "Customer of the old York Garage Pros records" } }, dec(rows.map((r) => r.raw.createdAt).sort((x, y) => x.__ts[0] - y.__ts[0])[0]));
  b.create(`customers/${custId}/byBusiness/${BIZ}`, { bizId: BIZ, customerId: custId, docIds: rows.map((r) => r.id), lastPurchaseDate: keep.issueDate });

  const payId = db().collection("payments").doc().id;
  for (const r of rows) {
    const s = r.saved;
    const isKeep = r.id === KEEP;
    const paid = isKeep ? DEPOSIT.amount : 0;
    const st = invoiceStatus({ total: s.total, amountPaid: paid });
    const data = {
      bizId: BIZ,
      seq: 1005,
      status: isKeep ? st.status : "void",
      validUntil: "",
      quoteKind: null,
      depositPct: 40,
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
      amountPaid: paid,
      creditTotal: 0,
      balance: st.balance,
      notes: r.pdf.notes.join("\n"),
      paymentMethod: null,
      vehicle: null,
      customerId: custId,
      jobId: null,
      revisesDocId: null,
      revisesNumber: null,
      replacesDocId: null,
      replacesNumber: null,
      creditReason: null,
      salePaymentId: null,
      pdfVersion: 1,
      originalPdfPath: r.raw.storagePath,
      importedFrom: { system: "Old invoice creator", note: isKeep ? "converted with the totals printed on its PDF; the real INV-1005 (owner's decision)" : `converted with the totals printed on its PDF; duplicate of INV-1005 ${KEEP.slice(0, 6)}` },
      ...(isKeep ? {} : { voidReason: VOID_REASON, voidedAt: FieldValue.serverTimestamp() }),
    };
    data.pdfFingerprint = pdfFingerprint(data);
    b.update(`documents/${r.id}`, data);
    b.create(`documents/${r.id}/private/billTo`, { clientName: contact.clientName, address: contact.address, postalCode: contact.postalCode, email: contact.email, phone: contact.phone, bizId: BIZ });
  }
  b.create(`payments/${payId}`, {
    kind: "payment",
    docId: KEEP,
    invoiceId: KEEP,
    quoteId: null,
    bizId: BIZ,
    docNumber: "INV-1005",
    receiptNumber,
    date: DEPOSIT.date,
    amount: DEPOSIT.amount,
    tip: 0,
    method: "",
    note: "Deposit (shown on the invoice PDF as Less Deposit); method not recorded in the old system",
    voided: false,
    paidToDate: DEPOSIT.amount,
    balanceAfter: round2(keep.saved.total - DEPOSIT.amount),
    pdfVersion: 0,
    storagePath: null,
  });
  b.update(`counters/${BIZ}_RECEIPT`, { next: counter.next + 1 });

  console.log(JSON.stringify({ batchId: b.id, ...b.summary(), customer: contact.clientName, receiptNumber, keep: { total: keep.saved.total, paid: DEPOSIT.amount, balance: round2(keep.saved.total - DEPOSIT.amount) }, voided: rows.slice(1).map((r) => `${r.id.slice(0, 6)} ${r.saved.total}`) }, null, 1));
  if (!APPLY) return console.log("Summary only. Add --apply to write.");
  const m = await b.apply();
  console.log(`Applied ${m.batchId}: ${m.created.length} created, ${m.updated.length} updated.`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

// Phase 8 held decision (owner, 2026-12-04): INV-1004, $988.75 installation.
// Go by content, not type/number:
//  - iJBrYo (INV-1004, shows the $395.50 deposit) becomes the one real invoice,
//    totals and lines as printed; original PDFs kept for reference.
//  - Two payments, each with the next RCP number: $395.50 on 2026-11-06 and
//    $593.25 on 2026-11-08, both E-Transfer (owner's answers).
//  - HpUEk3 (INV-1004 copy) and RCP-1011 (and its sale payment) void
//    "Duplicate (data cleanup)". Nothing deleted.
//  - Job: RCP-1011's internal costing (lead cost) copied to the invoice; expense
//    links swapped (owner's answer): $281.37 Nov 6 -> INV-1004, $553.70 Jan 19 -> RCP-1005.
//    Only jobId/jobNumber change on the expenses.
//   node scripts/migration/held-inv1004.cjs [--apply]
const fs = require("node:fs");
const path = require("node:path");
const { FieldValue } = require("@google-cloud/firestore");
const { db } = require("./lib/live.cjs");
const { Batch, enc, ownerUidFrom, round2, contactData, pdfFingerprint, ROOT } = require("./lib/apply.cjs");

const BIZ = "ygp";
const APPLY = process.argv.includes("--apply");
const KEEP = "iJBrYoS1itwZxUwEE5VW";
const DUP_INV = "HpUEk3N3wJK6y8akF7bC";
const OLD_RCP = "kItQqOeF7X0DLdVKuznN";
const OLD_SALE_PAY = "EmiVgM";
const GEORGE = "egTDh9zBhpe26V0fTqPA";
const EXP_TO_MICHEL = "p7T2AiYVumJtDvbf3Eim"; // Dornett $281.37, 2026-11-06
const EXP_TO_GEORGE = "xYEfkXpYWYWEOn3Jry8w"; // Dornett $553.70, 2026-01-19
const REASON = "Duplicate (data cleanup)";
const PAYS = [
  { date: "2026-11-06", amount: 395.5, note: "Deposit (shown on the original INV-1004 as Less Deposit)", pdfOf: KEEP },
  { date: "2026-11-08", amount: 593.25, note: "Balance (original INV-1004 copy and RCP-1011 show paid in full)", pdfOf: DUP_INV },
];
const STAMP_KEYS = /^(createdAt|createdBy|createdByEmail|updatedAt|updatedBy|updatedByEmail|migratedAt|migrationBatchId)$/;

(async () => {
  const orig = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots/before-phase8/firestore.json"), "utf8"));
  const now = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots/before-inv1004/firestore.json"), "utf8"));
  const audit = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/ygp/audit.json"), "utf8"));
  const b = new Batch("inv1004", ownerUidFrom(orig));
  const row = (id) => ({ ...audit.rows.find((r) => r.id === id), raw: orig[`documents/${id}`] });

  // ---- nothing changed since the snapshots
  const same = async (p, snapDoc) => {
    const s = await db().doc(p).get();
    if (JSON.stringify(enc(s.data())) !== JSON.stringify(snapDoc)) throw new Error(`${p} changed since the snapshot.`);
    return s.data();
  };
  for (const id of [KEEP, DUP_INV]) await same(`documents/${id}`, orig[`documents/${id}`]);
  const rcp = await same(`documents/${OLD_RCP}`, now[`documents/${OLD_RCP}`]);
  const costing = await same(`documents/${OLD_RCP}/private/costing`, now[`documents/${OLD_RCP}/private/costing`]);
  const salePayPath = Object.keys(now).find((p) => p.startsWith(`payments/${OLD_SALE_PAY}`));
  const salePay = await same(salePayPath, now[salePayPath]);
  const e1 = await same(`expenses/${EXP_TO_MICHEL}`, now[`expenses/${EXP_TO_MICHEL}`]);
  const e2 = await same(`expenses/${EXP_TO_GEORGE}`, now[`expenses/${EXP_TO_GEORGE}`]);
  if (rcp.status !== "paid" || rcp.salePaymentId !== salePayPath.split("/")[1] || salePay.voided) throw new Error("RCP-1011 is not in the expected state.");
  if (e1.jobId !== GEORGE || e2.jobId !== OLD_RCP || round2(e1.total) !== 281.37 || round2(e2.total) !== 553.7) throw new Error("Expenses are not in the expected state.");
  const custPath = Object.keys(now).find((p) => /^customers\/[^/]+\/byBusiness\/ygp$/.test(p) && (now[p].docIds || []).includes(OLD_RCP));
  const custLink = await same(custPath, now[custPath]);

  // ---- receipt numbers: next two in the sequence
  const counter = (await db().doc(`counters/${BIZ}_RECEIPT`).get()).data();
  const numbers = [counter.next, counter.next + 1].map((n) => `RCP-${n}`);
  for (const n of numbers) {
    const [a, c] = await Promise.all([db().collection("payments").where("receiptNumber", "==", n).get(), db().collection("documents").where("number", "==", n).get()]);
    if (!a.empty || !c.empty) throw new Error(`${n} is already used.`);
  }

  // ---- the invoice (kept) and its copy (void)
  const keep = row(KEEP);
  const dup = row(DUP_INV);
  for (const r of [keep, dup]) if (r.problems.length || round2(r.saved.total) !== 988.75) throw new Error(`${r.id} does not match its PDF / $988.75.`);
  const contact = contactData({ clientName: keep.raw.clientName, address: keep.raw.address, email: keep.raw.email, phone: keep.raw.phone });
  const invData = (r, isKeep) => {
    const s = r.saved;
    const d = {
      bizId: BIZ,
      seq: 1004,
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
      amountPaid: isKeep ? s.total : 0,
      creditTotal: 0,
      balance: isKeep ? 0 : s.total,
      notes: r.pdf.notes.join("\n"),
      paymentMethod: null,
      vehicle: null,
      customerId: custLink.customerId,
      jobId: null,
      revisesDocId: null,
      revisesNumber: null,
      replacesDocId: null,
      replacesNumber: null,
      creditReason: null,
      salePaymentId: null,
      pdfVersion: 1,
      originalPdfPath: r.raw.storagePath,
      importedFrom: {
        system: "Old invoice creator",
        note: isKeep
          ? "the one invoice for this job (owner's decision); originals: this PDF (deposit), the paid-in-full INV-1004 copy and RCP-1011 are on the payments"
          : "duplicate of INV-1004 (paid-in-full copy); its PDF is attached to the balance payment",
      },
      ...(isKeep ? {} : { voidReason: REASON, voidedAt: FieldValue.serverTimestamp() }),
    };
    // The stored original shows the deposit only: mark it as not current, so a fresh PDF is made when sent.
    d.pdfFingerprint = isKeep ? pdfFingerprint({ status: "partially_paid", amountPaid: 395.5, creditTotal: 0, balance: 593.25 }) : pdfFingerprint(d);
    return d;
  };
  b.update(`documents/${KEEP}`, invData(keep, true));
  b.update(`documents/${DUP_INV}`, invData(dup, false));
  for (const id of [KEEP, DUP_INV]) b.create(`documents/${id}/private/billTo`, { clientName: contact.clientName, address: contact.address, postalCode: contact.postalCode, email: contact.email, phone: contact.phone, bizId: BIZ });
  b.create(`documents/${KEEP}/private/costing`, { ...Object.fromEntries(Object.entries(costing).filter(([k]) => !STAMP_KEYS.test(k))), bizId: BIZ });

  // ---- payments
  let paid = 0;
  PAYS.forEach((p, i) => {
    paid = round2(paid + p.amount);
    b.create(`payments/${db().collection("payments").doc().id}`, {
      kind: "payment",
      docId: KEEP,
      invoiceId: KEEP,
      quoteId: null,
      bizId: BIZ,
      docNumber: "INV-1004",
      receiptNumber: numbers[i],
      date: p.date,
      amount: p.amount,
      tip: 0,
      method: "E-Transfer",
      note: p.note,
      voided: false,
      paidToDate: paid,
      balanceAfter: round2(988.75 - paid),
      pdfVersion: 0,
      storagePath: null,
      originalPdfPath: orig[`documents/${p.pdfOf}`].storagePath,
    });
  });
  if (paid !== 988.75) throw new Error("Payments do not add up to $988.75");
  b.update(`counters/${BIZ}_RECEIPT`, { next: counter.next + 2 });

  // ---- RCP-1011 and its sale payment: void
  b.update(`documents/${OLD_RCP}`, { status: "void", voidReason: REASON, voidedAt: FieldValue.serverTimestamp() });
  b.update(salePayPath, { voided: true, voidReason: `Receipt voided: ${REASON}`, voidedAt: FieldValue.serverTimestamp() });

  // ---- customer link, expenses
  b.update(custPath, { docIds: [...new Set([...(custLink.docIds || []), KEEP, DUP_INV])] });
  b.update(`expenses/${EXP_TO_MICHEL}`, { jobId: KEEP, jobNumber: "INV-1004" });
  b.update(`expenses/${EXP_TO_GEORGE}`, { jobId: GEORGE, jobNumber: "RCP-1005" });

  console.log(JSON.stringify({ batchId: b.id, ...b.summary(), receipts: numbers }, null, 1));
  if (!APPLY) return console.log("Summary only. Add --apply to write.");
  const m = await b.apply();
  console.log(`Applied ${m.batchId}: ${m.created.length} created, ${m.updated.length} updated.`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

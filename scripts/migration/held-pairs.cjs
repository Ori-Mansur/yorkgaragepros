// Phase 8 held decision (owner, 2026-12-04): invoice + sales receipt for the same job.
//   INV-1000 ($360) paid by RCP-1001; INV-1001 ($250) paid by RCP-1006.
//  - The invoice is converted (totals as printed on its PDF), paid in full.
//  - The receipt's existing payment record (same id, same receipt number) moves onto
//    the invoice: kind "payment", movedFrom = the receipt. No new receipt numbers.
//  - The receipt document leaves the income (void, reason says where its payment went),
//    so each job's income counts once. Nothing deleted.
//   node scripts/migration/held-pairs.cjs [--apply]
const fs = require("node:fs");
const path = require("node:path");
const { FieldValue } = require("@google-cloud/firestore");
const { db } = require("./lib/live.cjs");
const { Batch, enc, ownerUidFrom, round2, contactData, phoneKey, emailKey, pdfFingerprint, ROOT } = require("./lib/apply.cjs");

const BIZ = "ygp";
const APPLY = process.argv.includes("--apply");
const PAIRS = [
  { inv: "LVD5J7DSQokE9UOrxixw", rcp: "HQPkezqdRb5EoriVtA6v" }, // INV-1000 / RCP-1001
  { inv: "d83KJUCKwyNEJoJ01ZNE", rcp: "1YeMKeg67FNyxSC2hmmT" }, // INV-1001 / RCP-1006
];

(async () => {
  const orig = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots/before-phase8/firestore.json"), "utf8"));
  const now = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots/before-pairs/firestore.json"), "utf8"));
  const audit = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/ygp/audit.json"), "utf8"));
  const b = new Batch("pairs", ownerUidFrom(orig));
  const same = async (p, snapDoc) => {
    const s = await db().doc(p).get();
    if (JSON.stringify(enc(s.data())) !== JSON.stringify(snapDoc)) throw new Error(`${p} changed since the snapshot.`);
    return s.data();
  };
  const out = [];

  for (const { inv, rcp } of PAIRS) {
    const r = { ...audit.rows.find((x) => x.id === inv), raw: orig[`documents/${inv}`] };
    await same(`documents/${inv}`, r.raw);
    if (r.raw.bizId || r.type !== "INVOICE" || r.problems.length) throw new Error(`${inv} is not an unconverted, PDF-matching invoice.`);
    const rd = await same(`documents/${rcp}`, now[`documents/${rcp}`]);
    const payPath = `payments/${rd.salePaymentId}`;
    const pay = await same(payPath, now[payPath]);
    if (rd.status !== "paid" || pay.kind !== "sale" || pay.voided || pay.docId !== rcp) throw new Error(`${rd.number} is not a paid sales receipt.`);
    const total = round2(r.saved.total);
    if (round2(rd.total) !== total || round2(pay.amount) !== total) throw new Error(`${r.number} $${total} vs ${rd.number} $${rd.total}`);
    // Same customer: exact phone or email.
    const ri = contactData({ clientName: r.raw.clientName, address: r.raw.address, email: r.raw.email, phone: r.raw.phone });
    const rr = contactData({ clientName: rd.clientName, address: rd.address, email: rd.email, phone: rd.phone });
    if (!((ri.phoneKey && ri.phoneKey === rr.phoneKey) || (ri.emailKey && ri.emailKey === rr.emailKey))) throw new Error(`${r.number} and ${rd.number}: no exact phone/email match.`);
    const custPath = `customers/${rd.customerId}/byBusiness/${BIZ}`;
    const link = await same(custPath, now[custPath]);

    const s = r.saved;
    const data = {
      bizId: BIZ,
      seq: Number(r.number.split("-")[1]),
      status: "paid",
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
      total,
      amountPaid: total,
      creditTotal: 0,
      balance: 0,
      notes: r.pdf.notes.join("\n"),
      paymentMethod: null,
      vehicle: null,
      customerId: rd.customerId,
      jobId: null,
      revisesDocId: null,
      revisesNumber: null,
      replacesDocId: null,
      replacesNumber: null,
      creditReason: null,
      salePaymentId: null,
      pdfVersion: 1,
      originalPdfPath: r.raw.storagePath,
      importedFrom: { system: "Old invoice creator", note: `converted with the totals printed on its PDF; paid by ${rd.number} (same job, owner's decision)` },
    };
    // The stored original shows the full amount due: not current once paid, so a fresh PDF is made when sent.
    data.pdfFingerprint = pdfFingerprint({ status: "unpaid", amountPaid: 0, creditTotal: 0, balance: total });
    b.update(`documents/${inv}`, data);
    b.create(`documents/${inv}/private/billTo`, { clientName: ri.clientName, address: ri.address, postalCode: ri.postalCode, email: ri.email, phone: ri.phone, bizId: BIZ });
    b.update(payPath, {
      kind: "payment",
      docId: inv,
      invoiceId: inv,
      docNumber: r.number,
      paidToDate: total,
      balanceAfter: 0,
      movedFrom: rcp,
      originalPdfPath: rd.storagePath,
      note: `Recorded on ${rd.number} (sales receipt for the same job); now the payment on ${r.number}`,
    });
    b.update(`documents/${rcp}`, { status: "void", voidReason: `Same job as ${r.number}: recorded as the payment on it (counted once)`, voidedAt: FieldValue.serverTimestamp(), paymentMovedTo: inv });
    b.update(custPath, { docIds: [...new Set([...(link.docIds || []), inv])] });
    out.push(`${r.number} ${ri.clientName} $${total} <- ${rd.number} ${pay.date} ${pay.method} $${pay.amount} (payment ${payPath.split("/")[1].slice(0, 6)})`);
  }
  console.log(JSON.stringify({ batchId: b.id, ...b.summary(), pairs: out }, null, 1));
  if (!APPLY) return console.log("Summary only. Add --apply to write.");
  const m = await b.apply();
  console.log(`Applied ${m.batchId}: ${m.created.length} created, ${m.updated.length} updated.`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

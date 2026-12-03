// Phase 8 step 2: import the checked Wix plan (migration-data/work/wix/plan.json)
// into The Car Matcher, exactly as issued: numbers, dates, lines, discounts,
// taxes and totals are copied, never recalculated. One batch (see lib/apply.cjs).
//   node scripts/migration/wix-apply.cjs [snapshotLabel]          -> summary only
//   node scripts/migration/wix-apply.cjs [snapshotLabel] --apply  -> write
const fs = require("node:fs");
const path = require("node:path");
const { db } = require("./lib/live.cjs");
const { Batch, dayTs, ownerUidFrom, round2, contactData, phoneKey, emailKey, invoiceStatus, pdfFingerprint, ROOT } = require("./lib/apply.cjs");

const BIZ = "carmatcher";
const APPLY = process.argv.includes("--apply");
const label = process.argv.slice(2).find((a) => !a.startsWith("--")) || "before-phase8";

(async () => {
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots", label, "firestore.json"), "utf8"));
  const plan = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/work/wix/plan.json"), "utf8"));
  if (plan.problems.length) throw new Error("The plan has problems; re-run wix-parse.");
  const b = new Batch("wix", ownerUidFrom(snap));

  // Guards against a second run: nothing of this business imported yet.
  const already = await db().collection("documents").where("bizId", "==", BIZ).get();
  const clash = already.docs.filter((d) => plan.invoices.some((i) => i.number === d.data().number && d.data().type === "INVOICE"));
  if (clash.length) throw new Error(`Invoice numbers already in use: ${clash.map((d) => d.data().number).join(", ")}`);

  // Existing customers (any business): exact email or phone links to them.
  const existing = (await db().collection("customers").get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !c.mergedInto);

  const receiptsByInv = {};
  for (const r of plan.receipts) (receiptsByInv[r.invoiceNumber] ||= []).push(r);

  // ---- customers (groups from the plan: exact repeats only)
  const custId = {};
  const linkedExisting = [];
  for (const g of plan.customers) {
    const invs = plan.invoices.filter((i) => i.customerGroup === g.group).sort((x, y) => x.issueDate.localeCompare(y.issueDate));
    const latest = invs[invs.length - 1];
    const contact = contactData({ clientName: latest.customer.name, address: latest.customer.addressLines.join(", "), email: latest.customer.email, phone: latest.customer.phone });
    const match = existing.find((c) => (contact.emailKey && c.emailKey === contact.emailKey) || (contact.phoneKey && c.phoneKey === contact.phoneKey));
    const id = match ? match.id : db().collection("customers").doc().id;
    custId[g.group] = id;
    if (match) {
      linkedExisting.push(`${contact.clientName} -> existing ${match.clientName}`);
      b.update(`customers/${id}`, { bizIds: [...new Set([...(match.bizIds || []), BIZ])] });
    } else {
      b.create(`customers/${id}`, { ...contact, notes: "", bizIds: [BIZ], mergedInto: null, importedFrom: { system: "Wix", note: "Customer of the Wix invoices" } }, dayTs(invs[0].issueDate));
    }
    b.create(
      `customers/${id}/byBusiness/${BIZ}`,
      { bizId: BIZ, customerId: id, docIds: [], lastPurchaseDate: latest.issueDate },
      dayTs(invs[0].issueDate)
    );
  }

  // ---- invoices, their customer details, payments, original PDFs
  const byCustomerDocs = {};
  let sumTotal = 0;
  let sumPaid = 0;
  for (const inv of plan.invoices) {
    const docId = db().collection("documents").doc().id;
    const taxed = inv.hst > 0;
    const items = inv.items.map((it) => ({ desc: it.details ? `${it.name} - ${it.details}` : it.name, qty: it.qty, price: round2(it.price), taxable: taxed }));
    const lineSum = round2(inv.items.reduce((s, it) => s + it.lineTotal, 0));
    if (Math.abs(lineSum - inv.subtotal) > 0.004) throw new Error(`${inv.number}: lines ${lineSum} vs subtotal ${inv.subtotal}`);
    const rs = (receiptsByInv[inv.number] || []).sort((x, y) => x.date.localeCompare(y.date) || Number(x.receiptNumber) - Number(y.receiptNumber));
    const paid = round2(rs.reduce((s, r) => s + r.payments.reduce((t, p) => t + p.amount, 0), 0));
    if (Math.abs(paid - inv.amountPaid) > 0.004) throw new Error(`${inv.number}: receipts ${paid} vs paid ${inv.amountPaid}`);
    const st = invoiceStatus({ total: inv.total, amountPaid: paid });
    const original = `docs/${BIZ}/INVOICE/${inv.number}/wix-original.pdf`;
    const vehicles = inv.vehicles.map((v) => ({ description: v.description, vin: v.vin, odometer: "", purchased: !!v.purchased }));
    const main = vehicles.find((v) => v.purchased) || vehicles[0] || null;
    const data = {
      bizId: BIZ,
      type: "INVOICE",
      number: inv.number,
      seq: Number(inv.number),
      status: st.status,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate || "",
      validUntil: "",
      quoteKind: null,
      depositPct: 0,
      items,
      presetIds: [],
      discountType: inv.discountPct > 0 ? "percent" : "fixed",
      discountInput: inv.discountPct > 0 ? inv.discountPct : inv.discount,
      discountValue: inv.discount,
      promoLabel: "",
      subtotal: inv.subtotal,
      taxableSubtotal: taxed ? inv.subtotal : 0,
      hstRate: taxed ? 0.13 : 0,
      hst: inv.hst,
      total: inv.total,
      amountPaid: paid,
      creditTotal: 0,
      balance: st.balance,
      notes: inv.notes || "",
      paymentMethod: null,
      vehicle: main ? { description: main.description, vin: main.vin, odometer: "" } : null,
      vehicles,
      customerId: custId[inv.customerGroup],
      jobId: null,
      revisesDocId: null,
      revisesNumber: null,
      replacesDocId: null,
      replacesNumber: null,
      creditReason: null,
      salePaymentId: null,
      pdfVersion: 1,
      storagePath: original,
      originalPdfPath: original,
      importedFrom: { system: "Wix", note: `invoice ${inv.number}, receipt${rs.length > 1 ? "s" : ""} ${rs.map((r) => r.receiptNumber).join(", ")}` },
      ...(inv.bookAdjustment ? { bookAdjustment: inv.bookAdjustment } : {}),
    };
    data.pdfFingerprint = pdfFingerprint(data);
    b.create(`documents/${docId}`, data, dayTs(inv.issueDate));
    b.create(`documents/${docId}/private/billTo`, {
      clientName: inv.customer.name,
      address: inv.customer.addressLines.join(", "),
      postalCode: contactData({ address: inv.customer.addressLines.join(", ") }).postalCode,
      email: inv.customer.email || "",
      phone: inv.customer.phone || "",
      bizId: BIZ,
    });
    b.upload(path.join(ROOT, "migration-data/work/wix/invoices", `${inv.number}.pdf`), original);
    (byCustomerDocs[inv.customerGroup] ||= []).push(docId);
    sumTotal = round2(sumTotal + inv.total);

    let paidToDate = 0;
    for (const r of rs) {
      const rFile = `docs/${BIZ}/RECEIPT/wix-${r.receiptNumber}/wix-original.pdf`;
      b.upload(path.join(ROOT, "migration-data/wix", r.file), rFile);
      for (const p of r.payments) {
        paidToDate = round2(paidToDate + p.amount);
        const payId = db().collection("payments").doc().id;
        b.create(
          `payments/${payId}`,
          {
            kind: "payment",
            docId,
            invoiceId: docId,
            quoteId: null,
            bizId: BIZ,
            docNumber: inv.number,
            receiptNumber: r.receiptNumber,
            legacyReceiptNumber: r.receiptNumber,
            date: p.date,
            amount: round2(p.amount),
            tip: 0,
            method: p.method,
            note: `Wix receipt ${r.receiptNumber} (${p.wixMethod})`,
            voided: false,
            paidToDate,
            balanceAfter: round2(inv.total - paidToDate),
            pdfVersion: 0,
            storagePath: null,
            originalPdfPath: rFile,
            importedFrom: { system: "Wix", note: `receipt ${r.receiptNumber}` },
          },
          dayTs(p.date)
        );
        sumPaid = round2(sumPaid + p.amount);
      }
    }
  }
  // Customer links get their documents.
  for (const c of b.creates) {
    const m = c.path.match(/^customers\/([^/]+)\/byBusiness\//);
    if (!m) continue;
    const group = Object.keys(custId).find((g) => custId[g] === m[1]);
    c.data.docIds = byCustomerDocs[group] || [];
  }

  // ---- numbering: invoices continue at 0000046; gaps are logged on the business
  b.create(`counters/${BIZ}_INVOICE`, { bizId: BIZ, type: "INVOICE", prefix: "", pad: 7, next: 46 });
  const gapLog = plan.gaps.map((g) => ({ type: "INVOICE", from: g.from, to: g.to, reason: g.reason, loggedAtISO: new Date().toISOString(), batchId: b.id }));
  b.update(`businesses/${BIZ}`, { numberingGaps: gapLog });

  const expect = plan.totals;
  if (Math.abs(sumTotal - expect.total) > 0.004 || Math.abs(sumPaid - plan.paymentsTotal) > 0.004) throw new Error(`Totals differ from the plan: ${sumTotal}/${sumPaid}`);
  console.log(JSON.stringify({ batchId: b.id, ...b.summary(), invoicesTotal: sumTotal, paymentsTotal: sumPaid, linkedExisting }, null, 1));
  if (!APPLY) return console.log("Summary only. Add --apply to write.");
  const m = await b.apply();
  console.log(`Applied ${m.batchId}: ${m.created.length} created, ${m.updated.length} updated, ${m.files.length} files.`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

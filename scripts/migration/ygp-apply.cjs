// Phase 8 step 3: safe fixes for the old York Garage Pros records.
// Converts records in place (same id, same number, same stored PDF) to the new
// structure with the totals printed on their PDF (no more "≈"), adds the
// customer details, sale payments for receipts, customers (exact phone/email
// matches only), lead links and the number sequences.
// Held back for the owner's decision (printed): numbers used more than once,
// copies of another record, and invoices whose payment looks like a separate
// sales receipt (converting both would count the income twice).
//   node scripts/migration/ygp-apply.cjs [snapshotLabel]          -> summary only
//   node scripts/migration/ygp-apply.cjs [snapshotLabel] --apply  -> write
const fs = require("node:fs");
const path = require("node:path");
const { db } = require("./lib/live.cjs");
const { Batch, enc, dec, ownerUidFrom, round2, contactData, phoneKey, emailKey, pdfFingerprint, ROOT } = require("./lib/apply.cjs");

const BIZ = "ygp";
const APPLY = process.argv.includes("--apply");
const label = process.argv.slice(2).find((a) => !a.startsWith("--")) || "before-phase8";
const METHODS = { "E-TRANSFER": "E-Transfer", CASH: "Cash", "CREDIT CARD": "Credit Card", DEBIT: "Debit", CHEQUE: "Cheque", FINANCING: "Financing" };

(async () => {
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots", label, "firestore.json"), "utf8"));
  const audit = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/ygp/audit.json"), "utf8"));
  if (audit.findings.some((f) => f.kind === "mismatch")) throw new Error("The audit has record/PDF mismatches: resolve them first.");
  const b = new Batch("ygp", ownerUidFrom(snap));
  const rows = audit.rows.map((r) => ({ ...r, raw: snap[`documents/${r.id}`] }));
  const contactOf = (r) => contactData({ clientName: r.raw.clientName, address: r.raw.address, email: r.raw.email, phone: r.raw.phone });
  const same = (x, y) => {
    const a = contactOf(x);
    const c = contactOf(y);
    return (a.phoneKey && a.phoneKey === c.phoneKey) || (a.emailKey && a.emailKey === c.emailKey);
  };

  // ---- what is held back, and why
  const hold = {};
  for (const g of audit.duplicates) for (const id of g.ids) hold[id] = `number ${g.key.split("|")[1]} used ${g.ids.length} times`;
  const sig = (r) => JSON.stringify([r.type, contactOf(r).phoneKey, r.issueDate, r.recordItems, r.saved.discount, r.saved.total]);
  for (const r of rows) {
    const twin = rows.find((o) => o.id !== r.id && o.number !== r.number && sig(o) === sig(r));
    if (twin && !hold[r.id]) hold[r.id] = `same lines, customer, date and total as ${twin.number} (${twin.id.slice(0, 6)}), created ${r.createdAtISO.slice(0, 16)} vs ${twin.createdAtISO.slice(0, 16)}`;
  }
  for (const r of rows.filter((x) => x.type === "INVOICE" && !hold[x.id])) {
    const rc = rows.find((o) => o.type === "RECEIPT" && same(o, r) && Math.abs(o.saved.total - r.saved.total) < 0.005);
    if (rc) hold[r.id] = `paid by sales receipt ${rc.number} (${rc.issueDate}, ${rc.saved.paidVia}, same customer and amount): converting both would count the income twice`;
  }
  const todo = rows.filter((r) => !hold[r.id]);

  // ---- nothing changed since the snapshot/audit
  for (const r of todo) {
    const live = await db().doc(`documents/${r.id}`).get();
    if (JSON.stringify(enc(live.data())) !== JSON.stringify(r.raw)) throw new Error(`${r.number} (${r.id}) changed since the snapshot; re-run snapshot + audit.`);
  }

  // ---- customers: exact phone/email matches only (also against existing customers)
  const existing = (await db().collection("customers").get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((c) => !c.mergedInto);
  const parent = Object.fromEntries(todo.map((r) => [r.id, r.id]));
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (let i = 0; i < todo.length; i++) for (let j = i + 1; j < todo.length; j++) if (same(todo[i], todo[j])) parent[find(todo[i].id)] = find(todo[j].id);
  const groups = {};
  for (const r of todo) (groups[find(r.id)] ||= []).push(r);

  const leads = Object.entries(snap).filter(([p]) => /^(contacts|quote_requests)\/[^/]+$/.test(p));
  const custOfDoc = {};
  const report = { customers: [], linkedExisting: [], nameDiffers: [], leadsLinked: [], leadsUnmatched: [] };
  const leadDone = new Set();
  for (const members of Object.values(groups)) {
    members.sort((x, y) => x.issueDate.localeCompare(y.issueDate) || x.createdAtISO.localeCompare(y.createdAtISO));
    const latest = members[members.length - 1];
    const contact = contactOf(latest);
    const names = [...new Set(members.map((m) => m.raw.clientName.trim()))];
    if (names.length > 1) report.nameDiffers.push(names.join(" / "));
    const match = existing.find((c) => (contact.emailKey && c.emailKey === contact.emailKey) || (contact.phoneKey && c.phoneKey === contact.phoneKey));
    const id = match ? match.id : db().collection("customers").doc().id;
    members.forEach((m) => (custOfDoc[m.id] = id));
    const mLeads = leads.filter(([, l]) => (phoneKey(l.phone) && phoneKey(l.phone) === contact.phoneKey) || (emailKey(l.email) && emailKey(l.email) === contact.emailKey));
    const link = {
      bizId: BIZ,
      customerId: id,
      docIds: members.map((m) => m.id),
      lastPurchaseDate: members.map((m) => m.issueDate).sort().pop(),
      ...(mLeads.length ? { leadSource: "Website", leadPlatformId: "", leadUrl: "", leadCost: 0, leadRefs: mLeads.map(([p]) => p) } : {}),
    };
    if (match) {
      report.linkedExisting.push(`${contact.clientName} -> ${match.clientName} (${match.bizIds.join(",")})`);
      b.update(`customers/${id}`, { bizIds: [...new Set([...(match.bizIds || []), BIZ])] });
    } else {
      b.create(`customers/${id}`, { ...contact, notes: "", bizIds: [BIZ], mergedInto: null, importedFrom: { system: "Old invoice creator", note: "Customer of the old York Garage Pros records" } }, members[0].raw.createdAt ? dec(members[0].raw.createdAt) : undefined);
    }
    b.create(`customers/${id}/byBusiness/${BIZ}`, link);
    report.customers.push(`${contact.clientName}: ${members.map((m) => m.number).join(", ")}${mLeads.length ? ` + lead ${mLeads.map(([p]) => p.split("/")[0]).join(", ")}` : ""}`);
    for (const [p] of mLeads) {
      leadDone.add(p);
      b.update(p, { customerId: id, customerBizId: BIZ });
      report.leadsLinked.push(`${p} -> ${contact.clientName}`);
    }
  }
  for (const [p, l] of leads) if (!leadDone.has(p)) report.leadsUnmatched.push(`${p} ${l.name} (${l.source || ""})`);

  // ---- documents
  for (const r of todo) {
    const s = r.saved;
    const isReceipt = r.type === "RECEIPT";
    const method = isReceipt ? METHODS[String(s.paidVia).toUpperCase()] : null;
    if (isReceipt && !method) throw new Error(`${r.number}: unknown payment method "${s.paidVia}"`);
    const items = r.pdf.items.map((it) => ({ desc: it.desc, qty: it.qty, price: round2(it.price), taxable: s.hstShown }));
    const payId = isReceipt ? db().collection("payments").doc().id : null;
    const data = {
      bizId: BIZ,
      seq: Number(String(r.number).split("-").pop()),
      status: isReceipt ? "paid" : r.type === "QUOTE" ? "open" : "unknown",
      validUntil: r.type === "QUOTE" ? s.validUntil || "" : "",
      quoteKind: r.type === "QUOTE" ? "firm" : null,
      depositPct: 0,
      items,
      presetIds: [],
      discountType: "fixed",
      discountInput: s.discount,
      discountValue: s.discount,
      subtotal: s.subtotal,
      taxableSubtotal: s.hstShown ? s.subtotal : 0,
      hstRate: s.hstShown ? 0.13 : 0,
      hst: s.hst,
      total: s.total,
      amountPaid: isReceipt ? s.total : 0,
      creditTotal: 0,
      balance: isReceipt ? 0 : r.type === "INVOICE" ? s.total : 0,
      notes: r.pdf.notes.join("\n"),
      paymentMethod: method,
      vehicle: null,
      customerId: custOfDoc[r.id],
      jobId: null,
      revisesDocId: null,
      revisesNumber: null,
      replacesDocId: null,
      replacesNumber: null,
      creditReason: null,
      salePaymentId: payId,
      pdfVersion: 1,
      originalPdfPath: r.raw.storagePath,
      importedFrom: {
        system: "Old invoice creator",
        note: isReceipt || r.type === "QUOTE" ? "converted with the totals printed on its PDF" : "converted with the totals printed on its PDF; payment was not recorded in the old system",
      },
    };
    data.pdfFingerprint = pdfFingerprint(data);
    b.update(`documents/${r.id}`, data);
    b.create(`documents/${r.id}/private/billTo`, { ...pick(contactOf(r), ["clientName", "address", "postalCode", "email", "phone"]), bizId: BIZ });
    if (isReceipt) {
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
  // ---- number sequences continue after the highest number in use (held records included)
  const next = (prefix) => Math.max(...rows.map((r) => String(r.number)).filter((n) => n.startsWith(`${prefix}-`)).map((n) => Number(n.split("-")[1]))) + 1;
  for (const [type, prefix] of [["INVOICE", "INV"], ["QUOTE", "QTE"], ["RECEIPT", "RCP"]]) b.create(`counters/${BIZ}_${type}`, { bizId: BIZ, type, prefix, pad: 0, next: next(prefix) });

  const held = rows.filter((r) => hold[r.id]).map((r) => `${r.number} ${r.id.slice(0, 6)} ${r.raw.clientName} ${r.saved.total}: ${hold[r.id]}`);
  console.log(JSON.stringify({ batchId: b.id, ...b.summary(), converted: todo.map((r) => r.number), held, counters: { INV: next("INV"), QTE: next("QTE"), RCP: next("RCP") }, ...report }, null, 1));
  fs.writeFileSync(path.join(ROOT, "migration-data/ygp/apply-plan.json"), JSON.stringify({ held: rows.filter((r) => hold[r.id]).map((r) => ({ id: r.id, number: r.number, reason: hold[r.id] })), ...report }, null, 1));
  if (!APPLY) return console.log("Summary only. Add --apply to write.");
  const m = await b.apply();
  console.log(`Applied ${m.batchId}: ${m.created.length} created, ${m.updated.length} updated.`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});

function pick(o, keys) {
  return Object.fromEntries(keys.map((k) => [k, o[k] ?? ""]));
}

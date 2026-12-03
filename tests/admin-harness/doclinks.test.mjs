// Customer document links (functions/docLinks.js) against an in-memory database.
//   node tests/admin-harness/doclinks.test.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createDb, FieldValue } from "./fake-admin-db.mjs";
import * as esmMessages from "../../src/js/admin/messages.js";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { _docLinksTest: T } = require("./docLinks.js");
const cjsMessages = require("./messages.js");

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

const fp = (d) => T.pdfFingerprint(d);
const inv1 = { bizId: "b1", type: "INVOICE", number: "INV-1", status: "partially_paid", issueDate: "2026-11-01", dueDate: "2026-11-15", items: [{ desc: "Door install", qty: 1, price: 1000, taxable: true }], subtotal: 1000, hst: 130, hstRate: 0.13, total: 1130, amountPaid: 500, creditTotal: 0, balance: 630, discountValue: 0, storagePath: "docs/b1/INVOICE/INV-1/v1.pdf", pdfVersion: 1 };
inv1.pdfFingerprint = fp(inv1);
const bill = (name, address, postalCode, email, phone) => ({ bizId: "b1", clientName: name, address, postalCode, email, phone });

const seed = {
  "businesses/b1": { name: "Biz One", legalName: "Biz One Inc.", phone: "905-555-0000", website: "example.com", colorPrimary: "#f59e0b", colorDark: "#1e293b", logoUrl: "/logo.png", googleReviewUrl: "https://g.page/r/biz/review", homestarsUrl: "https://homestars.com/biz", emailFromAddress: "office@example.com", emailFromName: "Biz One" },
  "documents/inv1": inv1,
  "documents/inv1/private/billTo": bill("Matthew Smith", "12 Main St, Newmarket, ON L3X 1A1", "L3X 1A1", "matt@example.com", "(905) 555-1234"),
  "payments/p1": { bizId: "b1", invoiceId: "inv1", docId: "inv1", receiptNumber: "RCP-1", date: "2026-11-02", amount: 500, method: "E-Transfer", kind: "payment", voided: false },
  "payments/p2": { bizId: "b1", invoiceId: "inv1", docId: "inv1", receiptNumber: "RCP-2", date: "2026-11-03", amount: 50, method: "Cash", kind: "payment", voided: true },
  "documents/old1": { bizId: "b1", type: "INVOICE", number: "INV-2", status: "void", replacedBy: "inv2", replacedByNumber: "INV-3", issueDate: "2026-10-01", items: [], subtotal: 100, hst: 13, total: 113, amountPaid: 0, balance: 113 },
  "documents/old1/private/billTo": bill("Ann Lee", "1 King St, Toronto, ON M5V 2T6", "M5V 2T6", "ann@example.com", "416-555-0101"),
  "documents/inv2": { bizId: "b1", type: "INVOICE", number: "INV-3", status: "unpaid", replacesDocId: "old1", replacesNumber: "INV-2", issueDate: "2026-10-05", items: [{ desc: "Spring", qty: 1, price: 200 }], subtotal: 200, hst: 26, total: 226, amountPaid: 0, creditTotal: 0, balance: 226, discountValue: 0 },
  "documents/inv2/private/billTo": bill("Ann Lee", "1 King St, Toronto, ON M5V 2T6", "M5V 2T6", "ann@example.com", "416-555-0101"),
  "documents/void1": { bizId: "b1", type: "RECEIPT", number: "RCP-9", status: "void", voidReason: "Entered twice", issueDate: "2026-09-01", items: [], total: 50 },
  "documents/void1/private/billTo": bill("Secret Person", "9 Hidden Rd, Aurora, ON L4G 1A1", "L4G 1A1", "s@example.com", "905-555-9999"),
  "documents/qte1": { bizId: "b1", type: "QUOTE", quoteKind: "firm", number: "QTE-1", status: "open", issueDate: "2026-11-10", items: [{ desc: "Opener", qty: 1, price: 500 }], subtotal: 500, hst: 65, total: 565, amountPaid: 0, balance: 0, depositPct: 40, discountValue: 0 },
  "documents/qte1/private/billTo": bill("No Postal", "Somewhere", "", "np@example.com", ""),
  "documents/legacy1": { type: "INVOICE", number: "INV-0001", items: [] },
};

let clock = Date.parse("2026-12-03T15:00:00Z");
const sms = [];
let smsFail = false;
const db = createDb(seed);
const core = T.makeCore({
  db,
  FieldValue,
  bucket: { file: () => ({ download: async () => [Buffer.from("%PDF-1.4 test pdf")] }) },
  sendSms: async (phone, text) => {
    if (smsFail) throw new Error("gateway down");
    sms.push({ phone, text });
  },
  salt: "test-salt-0123456789",
  siteUrl: "https://site.test/",
  now: () => clock,
});
const call = (body, ua = IPHONE) => core.handle(body, ua);
const json = (x) => JSON.stringify(x);
let n = 0;
const ok = (name) => console.log(`ok ${++n} - ${name}`);

// ---- link creation
const l1 = await core.ensureLink("inv1");
assert.match(l1.token, T.TOKEN_RE);
assert.equal(l1.hasPostal, true);
assert.equal((await core.ensureLink("inv1")).token, l1.token, "same link every time");
assert.equal(db.store.get("docSecrets/inv1").postalHash.length > 20, true);
assert.equal(db.store.get(`publicLinks/${l1.token}`).docId, "inv1");
await assert.rejects(core.ensureLink("legacy1"), /legacy/);
ok("each document gets one long random link; old records are refused");

// ---- unknown / malformed tokens
assert.equal((await call({ action: "view", token: "short" })).status, 404);
assert.equal((await call({ action: "view", token: "A".repeat(32) })).status, 404);
assert.equal((await call({ action: "nope", token: l1.token })).status, 400);
ok("unknown links are 404");

// ---- locked view: no customer details
const v = await call({ action: "view", token: l1.token });
assert.equal(v.status, 200);
assert.equal(v.body.state, "locked");
assert.equal(v.body.doc.number, "INV-1");
assert.equal(v.body.doc.total, 1130);
assert.equal(v.body.doc.balance, 630);
assert.equal(v.body.payments.length, 1, "voided payments are not listed");
assert.equal(v.body.payments[0].amount, 500);
assert.equal(v.body.canUnlock, true);
assert.equal(v.body.business.name, "Biz One");
for (const secret of ["Matthew", "Main St", "matt@", "555-1234", "L3X", "items", "Door install", db.store.get("docSecrets/inv1").postalHash, "googleReviewUrl", "emailFromAddress"]) {
  assert.ok(!json(v.body).includes(secret), `locked view must not include ${secret}`);
}
ok("locked view shows branding, number, date, totals, payments, balance only");

// ---- open tracking
let link = db.store.get(`publicLinks/${l1.token}`);
assert.equal(link.openCount, 1);
assert.equal(link.firstOpenedAtISO, "2026-12-03T15:00:00.000Z");
let events = db.list(`publicLinks/${l1.token}/events`).map(([, e]) => e);
assert.equal(events.length, 1);
assert.deepEqual([events[0].type, events[0].device, events[0].os, events[0].browser, events[0].bizId], ["open", "phone", "iOS", "Safari", "b1"]);
assert.ok(!json(events[0]).match(/\d+\.\d+\.\d+\.\d+/), "no IP address");
await call({ action: "view", token: l1.token, admin: true }, WINDOWS);
assert.equal(db.store.get(`publicLinks/${l1.token}`).openCount, 1, "admin views do not count");
clock += 60000;
await call({ action: "view", token: l1.token }, WINDOWS);
link = db.store.get(`publicLinks/${l1.token}`);
assert.equal(link.openCount, 2);
assert.equal(link.firstOpenedAtISO, "2026-12-03T15:00:00.000Z", "first open kept");
assert.equal(link.lastOpenedAtISO, "2026-12-03T15:01:00.000Z");
ok("opens counted (first, last, count, device); admin views not counted");

// ---- unlock
let u = await call({ action: "unlock", token: l1.token, postal: "L3X 9Z9" });
assert.equal(u.status, 403);
assert.equal(u.body.error, "wrong_postal");
assert.equal(u.body.triesLeft, 4);
assert.ok(!json(u.body).includes("Matthew"));
u = await call({ action: "unlock", token: l1.token, postal: " l3x1a1 " });
assert.equal(u.status, 200, "postal code: any case, spaces ignored");
assert.equal(u.body.state, "unlocked");
assert.equal(u.body.doc.billTo.clientName, "Matthew Smith");
assert.equal(u.body.doc.items[0].desc, "Door install");
assert.equal(u.body.review.google, "https://g.page/r/biz/review");
assert.equal(u.body.review.homestars, "https://homestars.com/biz");
assert.equal(u.body.contact.email, "m•••@example.com");
assert.equal(u.body.contact.phone, "•••-•••-1234");
assert.ok(u.body.activity.some((a) => a.text === "Invoice INV-1 issued"));
assert.ok(u.body.activity.some((a) => a.text === "First opened"));
assert.ok(u.body.activity.some((a) => a.text.startsWith("Payment received: $500.00")));
assert.ok(!json(u.body).includes(db.store.get("docSecrets/inv1").postalHash), "hash never sent");
assert.deepEqual(db.store.get(`publicLinks/${l1.token}`).unlockFails, [], "fails cleared after success");
const unlockValue = u.body.unlock;
events = db.list(`publicLinks/${l1.token}/events`).map(([, e]) => e.type);
assert.ok(events.includes("unlock_fail") && events.includes("unlock_ok"));
ok("postal code unlocks the full document; failures and successes logged");

// ---- remembered unlock
let rv = await call({ action: "view", token: l1.token, unlock: unlockValue });
assert.equal(rv.body.state, "unlocked");
rv = await call({ action: "view", token: l1.token, unlock: unlockValue.replace(/.$/, (c) => (c === "A" ? "B" : "A")) });
assert.equal(rv.body.state, "locked");
assert.equal(rv.body.unlockExpired, true);
const l2 = await core.ensureLink("inv2");
rv = await call({ action: "view", token: l2.token, unlock: unlockValue });
assert.equal(rv.body.state, "locked", "an unlock works for its own link only");
ok("the browser is remembered; tampered or other-link unlocks are refused");

// ---- rate limit per link
for (let i = 0; i < 5; i++) assert.equal((await call({ action: "unlock", token: l2.token, postal: "A1A 1A1" })).status, 403);
u = await call({ action: "unlock", token: l2.token, postal: "M5V 2T6" });
assert.equal(u.status, 429, "even the right code waits after 5 failures");
assert.equal(u.body.retryMinutes, 60);
clock += 61 * 60000;
u = await call({ action: "unlock", token: l2.token, postal: "M5V2T6" });
assert.equal(u.status, 200);
ok("5 failed tries per hour per link, then locked out for the hour");

// ---- postal code changed in the admin
const before = db.store.get("docSecrets/inv1").postalHash;
await core.syncBillTo("inv1", { postalCode: "L3X 2B2" });
assert.notEqual(db.store.get("docSecrets/inv1").postalHash, before);
rv = await call({ action: "view", token: l1.token, unlock: unlockValue });
assert.equal(rv.body.state, "locked", "a changed postal code needs the new code");
assert.equal((await call({ action: "unlock", token: l1.token, postal: "L3X 2B2" })).status, 200);
await core.syncBillTo("inv1", { postalCode: "L3X 1A1" });
const l1unlock = (await call({ action: "unlock", token: l1.token, postal: "L3X1A1" })).body.unlock;
ok("editing the customer's postal code updates the check");

// ---- revised invoice: old link shows the current version
const lOld = await core.ensureLink("old1");
const vo = await call({ action: "view", token: lOld.token });
assert.equal(vo.body.state, "locked");
assert.equal(vo.body.doc.number, "INV-3");
assert.equal(vo.body.replacedFrom, "INV-2");
const uo = await call({ action: "unlock", token: lOld.token, postal: "M5V 2T6" });
assert.equal(uo.body.doc.number, "INV-3");
assert.equal(uo.body.doc.replacesNumber, "INV-2");
ok("a revised invoice's old link shows the current version");

// ---- voided document
const lv = await core.ensureLink("void1");
const vv = await call({ action: "view", token: lv.token });
assert.deepEqual(vv.body, { state: "voided" });
assert.deepEqual((await call({ action: "unlock", token: lv.token, postal: "L4G 1A1" })).body, { state: "voided" });
ok("a voided document's link says so and nothing else");

// ---- no postal code on file
const lq = await core.ensureLink("qte1");
assert.equal(lq.hasPostal, false);
assert.equal((await call({ action: "view", token: lq.token })).body.canUnlock, false);
assert.equal((await call({ action: "unlock", token: lq.token, postal: "L3X 1A1" })).body.error, "no_postal");
ok("no postal code on file: totals only, cannot unlock");

// ---- email me / text me (contact on file only)
assert.equal((await call({ action: "emailMe", token: l1.token })).status, 401, "needs the unlock");
const em = await call({ action: "emailMe", token: l1.token, unlock: l1unlock, to: "attacker@evil.test" });
assert.equal(em.status, 200);
assert.equal(em.body.to, "m•••@example.com");
const mails = db.list("mail").map(([, m]) => m);
assert.equal(mails.length, 1);
assert.equal(mails[0].to, "matt@example.com", "never a typed-in address");
assert.equal(mails[0].from, '"Biz One" <office@example.com>');
assert.equal(mails[0].message.attachments[0].filename, "INV-1.pdf", "stored PDF attached when current");
assert.ok(mails[0].message.text.includes(`https://site.test/d/${l1.token}`));
assert.ok(mails[0].message.text.includes("https://g.page/r/biz/review"), "review line on invoices");
let log = db.list("sendLog").map(([, s]) => s);
assert.equal(log.at(-1).kind, "customer-request");
assert.equal(log.at(-1).channel, "email");
assert.equal(log.at(-1).pdfVersion, 1);
const tm = await call({ action: "textMe", token: l1.token, unlock: l1unlock, phone: "4165550000" });
assert.equal(tm.status, 200);
assert.equal(sms.at(-1).phone, "+19055551234", "never a typed-in number");
assert.ok(sms.at(-1).text.startsWith("Hi Matthew, here is your invoice INV-1 from Biz One: https://site.test/d/"));
await call({ action: "emailMe", token: l1.token, unlock: l1unlock });
await call({ action: "emailMe", token: l1.token, unlock: l1unlock });
assert.equal((await call({ action: "emailMe", token: l1.token, unlock: l1unlock })).status, 429, "3 per day");
ok("email me / text me go to the contact on file, logged, 3 per day");

// ---- stale PDF is not attached
db.store.get("documents/inv1").amountPaid = 600;
db.store.get("documents/inv1").balance = 530;
const l1b = await core.ensureLink("inv1");
clock += DAYMS();
await call({ action: "emailMe", token: l1b.token, unlock: l1unlock });
assert.equal(db.list("mail").map(([, m]) => m).at(-1).message.attachments, undefined, "PDF changed since: link only");
ok("an out-of-date stored PDF is not attached");
function DAYMS() {
  return 24 * 3600 * 1000 + 1000;
}

// ---- text failure is logged
smsFail = true;
const tf = await call({ action: "textMe", token: l1.token, unlock: l1unlock });
assert.equal(tf.status, 502);
assert.equal(db.list("sendLog").map(([, s]) => s).at(-1).status, "failed");
smsFail = false;
ok("a failed text is logged as failed");

// ---- clicks
assert.equal((await call({ action: "track", token: l1.token, event: "pdf" })).status, 200);
assert.equal((await call({ action: "track", token: l1.token, event: "google_review" })).status, 200);
assert.equal((await call({ action: "track", token: l1.token, event: "homestars" })).status, 200);
assert.equal((await call({ action: "track", token: l1.token, event: "steal" })).status, 400);
await call({ action: "track", token: l1.token, event: "pdf", admin: true });
const counts = db.store.get(`publicLinks/${l1.token}`).counts;
assert.deepEqual([counts.pdf, counts.google_review, counts.homestars, counts.email_me, counts.text_me], [1, 1, 1, 4, 1]);
ok("PDF, review and HomeStars clicks counted (admin clicks not)");

// ---- admin text
const at = await core.adminSendText({ docId: "inv1", to: "905 555 1234", text: "Hello from the admin", pdfVersion: 2 }, { uid: "u1", email: "admin@example.com" });
assert.equal(at.ok, true);
log = db.list("sendLog").map(([, s]) => s);
assert.deepEqual([log.at(-1).channel, log.at(-1).to, log.at(-1).sentByEmail, log.at(-1).pdfVersion, log.at(-1).linkToken], ["sms", "+19055551234", "admin@example.com", 2, l1.token]);
const ap = await core.adminSendText({ docId: "inv1", paymentId: "p1", to: "9055551234", text: "Receipt" }, { uid: "u1", email: "admin@example.com" });
assert.equal(ap.ok, true);
assert.equal(db.list("sendLog").map(([, s]) => s).at(-1).number, "RCP-1");
await assert.rejects(core.adminSendText({ docId: "inv1", to: "12", text: "x" }, { uid: "u1", email: "a" }), /bad_phone/);
ok("admin texts are sent and logged with channel, to, time, version");

// ---- device types
const dev = (ua) => {
  const d = T.deviceOf(ua);
  return `${d.type}/${d.os}/${d.browser}`;
};
assert.equal(dev(IPHONE), "phone/iOS/Safari");
assert.equal(dev(IPAD), "tablet/iOS/Safari");
assert.equal(dev(ANDROID), "phone/Android/Chrome");
assert.equal(dev(WINDOWS), "computer/Windows/Chrome");
assert.equal(T.deviceOf("WhatsApp/2.23").bot, true);
ok("device type, OS and browser from the user agent");

// ---- message templates: admin (ES module) and functions (CommonJS) agree
const biz = seed["businesses/b1"];
const cases = [
  { business: biz, doc: inv1, link: "https://x/d/abc", customerName: "Matthew Smith" },
  { business: biz, doc: seed["documents/qte1"], link: "https://x/d/q", customerName: "" },
  { business: { ...biz, googleReviewUrl: "" }, doc: inv1, link: "L", customerName: "Al" },
  { business: biz, doc: inv1, payment: { receiptNumber: "RCP-1", amount: 500, balanceAfter: 630, kind: "payment" }, link: "L", customerName: "Matthew" },
  { business: { ...biz, messageTemplates: { smsText: "{business}: {docType} {number} {link} {review}", reviewText: "Review us: {googleReviewUrl}" } }, doc: inv1, link: "L" },
];
for (const c of cases) assert.deepEqual(esmMessages.renderMessages(c), cjsMessages.renderMessages(c));
const [mInv, mQte, mNoLink, mPay, mCustom] = cases.map((c) => cjsMessages.renderMessages(c));
assert.equal(mInv.sms, "Hi Matthew, here is your invoice INV-1 from Biz One: https://x/d/abc\nHappy with the work? A quick Google review helps us a lot: https://g.page/r/biz/review");
assert.equal(mQte.review, "", "no review request on quotes");
assert.ok(mQte.sms.startsWith("Hi, here is your quote QTE-1"));
assert.ok(mQte.emailText.includes("A 40% deposit ($226.00) confirms the job."));
assert.equal(mNoLink.review, "", "no Google link: no review line");
assert.ok(!mNoLink.emailText.includes("\n\n\n"));
assert.ok(mPay.sms.includes("receipt RCP-1") && mPay.review);
assert.ok(mPay.emailText.includes("We received your payment of $500.00. Remaining balance: $630.00."));
assert.equal(mCustom.sms, "Biz One: invoice INV-1 L Review us: https://g.page/r/biz/review");
assert.equal(mInv.subject, "Biz One - invoice INV-1");
ok("message templates: same text in the admin and the functions; review only on invoices and receipts");

console.log(`\nall ${n} doc-link checks passed`);

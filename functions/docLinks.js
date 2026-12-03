/**
 * Customer document links: https://<site>/d/{token}
 *
 * Every issued invoice / quote / receipt / credit note gets a long random link
 * (192 bits). The page (src/components/vue/DocLinkPage.vue) talks only to
 * docLink below; it never reads Firestore itself.
 *
 *   docLink (HTTPS, public)
 *     view      business branding, type, number, date, totals, payments and
 *               balance. No customer name, address, phone or email.
 *     unlock    postal code -> the full document. The code is compared here
 *               as an HMAC with a secret salt (LINK_SALT); the postal code and
 *               its hash never go to the browser. Failed tries are limited per
 *               link. A signed "remembered unlock" lets the same browser in
 *               again without the code.
 *     emailMe / textMe   send the document to the email / phone on file only.
 *     track     PDF download, Google review and HomeStars clicks.
 *   docLinkAdmin (callable, admins of the document's business)
 *     ensure    the link of a document (created if missing)
 *     sendText  text a document / receipt (SMSGate), logged in sendLog
 *   docLinkBillTo (trigger) keeps the postal-code hash in step with the
 *     customer details and creates the link of each new document.
 *
 * Collections (written only here; see firestore.rules):
 *   docSecrets/{docId}            { token, bizId, postalHash }  no client access
 *   publicLinks/{token}           { docId, bizId, number, type, hasPostal,
 *                                   openCount, first/lastOpenedAtISO, counts,
 *                                   unlockFails, sends }  admins: read
 *   publicLinks/{token}/events/*  { type, atISO, device, os, browser, docId, bizId }
 * Opens by admins (browsers signed in to the admin, or ?preview=1) are not
 * logged. No IP addresses are stored and no cookies are set.
 *
 * Secret:  firebase functions:secrets:set LINK_SALT   (long random string)
 * Config:  SITE_URL in functions/.env.<project id>
 */
const crypto = require("node:crypto");
const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { defineSecret, defineString } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { SMSGATE_USERNAME, SMSGATE_PASSWORD, normalizePhone, sendSms } = require("./sms.js");
const { assertBizAccess } = require("./access.js");
const { renderMessages, money, round2 } = require("./messages.js");

const REGION = "northamerica-northeast2";
const LINK_SALT = defineSecret("LINK_SALT");
const SITE_URL = defineString("SITE_URL");

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const UNLOCK_DAYS = 180; // a browser stays unlocked this long
const LIMITS = { unlockPerHour: 5, unlockPerDay: 15, sendsPerDay: 3 };
const TRACKED = ["pdf", "google_review", "homestars"];
const MAX_ATTACHMENT_B64 = 900 * 1024; // Firestore documents are limited to 1 MB

// ------------------------------------------------------------------ helpers

const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
const newToken = () => crypto.randomBytes(24).toString("base64url"); // 32 characters

const POSTAL_RE = /\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/i;
const normPostal = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Postal code on file: the billTo field, else found in the address. */
function postalOf(billTo) {
  const direct = normPostal(billTo && billTo.postalCode);
  if (direct) return direct;
  const m = String((billTo && billTo.address) || "").match(POSTAL_RE);
  return m ? normPostal(m[1] + m[2]) : "";
}
const hmac = (salt, s) => crypto.createHmac("sha256", salt).update(s).digest("base64url");
const postalHash = (salt, postal) => (normPostal(postal) ? hmac(salt, `postal|${normPostal(postal)}`) : "");
function sameString(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

/** "exp.signature": valid for this link, this document and this postal code. */
function signUnlock(salt, token, docId, hash, exp) {
  return `${exp}.${hmac(salt, `unlock|${token}|${docId}|${hash}|${exp}`)}`;
}
function verifyUnlock(salt, value, token, docId, hash, now) {
  const [exp, sig] = String(value || "").split(".");
  if (!hash || !sig || !(Number(exp) > now)) return false;
  return sameString(signUnlock(salt, token, docId, hash, Number(exp)), `${exp}.${sig}`);
}

/** Device type, OS and browser from the User-Agent (nothing else is kept). */
function deviceOf(ua) {
  const s = String(ua || "");
  const tablet = /iPad|Tablet|Kindle|Silk|SM-T\d/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s));
  const phone = !tablet && /Mobi|iPhone|iPod|Windows Phone/i.test(s);
  const type = tablet ? "tablet" : phone ? "phone" : s ? "computer" : "unknown";
  const os = /iPhone|iPad|iPod/.test(s)
    ? "iOS"
    : /Android/.test(s)
      ? "Android"
      : /Windows/.test(s)
        ? "Windows"
        : /CrOS/.test(s)
          ? "ChromeOS"
          : /Mac OS X|Macintosh/.test(s)
            ? "Mac"
            : /Linux/.test(s)
              ? "Linux"
              : "";
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /SamsungBrowser/.test(s)
      ? "Samsung Internet"
      : /FxiOS|Firefox\//.test(s)
        ? "Firefox"
        : /CriOS|Chrome\//.test(s)
          ? "Chrome"
          : /Safari\//.test(s)
            ? "Safari"
            : "";
  const bot = /bot|crawl|spider|slurp|facebookexternalhit|WhatsApp|Headless|curl|wget|python|node-fetch/i.test(s);
  return { type, os, browser, bot };
}

const maskEmail = (e) => {
  const [u, d] = String(e || "").split("@");
  return d ? `${u.slice(0, 1)}•••@${d}` : "";
};
const maskPhone = (p) => {
  const digits = String(p || "").replace(/\D/g, "");
  return digits.length >= 4 ? `•••-•••-${digits.slice(-4)}` : "";
};
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "").trim());

const docTitle = (d) =>
  d.type === "QUOTE" ? (d.quoteKind === "estimate" ? "Estimate" : "Quote") : { INVOICE: "Invoice", RECEIPT: "Receipt", CREDIT_NOTE: "Credit note" }[d.type] || "Document";

/** What the stored PDF showed; the same function runs in the admin (docService.js). */
const pdfFingerprint = (d) => [d.status, round2(d.amountPaid), round2(d.creditTotal), round2(d.balance)].join("|");

/** Sender of a business's email (same rules as src/js/admin/mail.js senderOf). */
function senderOf(business) {
  const address = String(business.emailFromAddress || "").trim();
  if (!validEmail(address)) return null;
  const name = String(business.emailFromName || business.name || "").replace(/"/g, "");
  return { from: name ? `"${name}" <${address}>` : address, replyTo: String(business.replyTo || "").trim() || address };
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Business fields the customer page may show (branding and contact). */
function publicBusiness(b) {
  const keep = ["name", "legalName", "hstNumber", "phone", "email", "website", "address", "logoUrl", "colorPrimary", "colorDark"];
  return Object.fromEntries(keep.map((k) => [k, b[k] || ""]));
}

// ------------------------------------------------------------------ core

/**
 * deps: { db, FieldValue, bucket, sendSms, normalizePhone, salt, siteUrl, now }
 * (injected so the tests can run it against an in-memory database).
 */
function makeCore(deps) {
  const { db, FieldValue: FV, bucket, salt, siteUrl } = deps;
  const now = deps.now || (() => Date.now());
  const iso = () => new Date(now()).toISOString();
  const docs = db.collection("documents");
  const links = db.collection("publicLinks");
  const secrets = db.collection("docSecrets");
  const linkUrl = (token) => `${String(siteUrl || "").replace(/\/+$/, "")}/d/${token}`;

  /** The link of a document, created on first use. */
  async function ensureLink(docId) {
    return db.runTransaction(async (tx) => {
      const secRef = secrets.doc(docId);
      const sec = await tx.get(secRef);
      if (sec.exists && sec.data().token) {
        return { token: sec.data().token, hasPostal: !!sec.data().postalHash, created: false };
      }
      const dSnap = await tx.get(docs.doc(docId));
      if (!dSnap.exists) throw new Error("not_found");
      const d = dSnap.data();
      if (!d.bizId) throw new Error("legacy");
      const bill = await tx.get(docs.doc(docId).collection("private").doc("billTo"));
      const hash = postalHash(salt, postalOf(bill.exists ? bill.data() : {}));
      const token = newToken();
      tx.set(secRef, { token, bizId: d.bizId, postalHash: hash, updatedAt: FV.serverTimestamp() });
      tx.set(links.doc(token), {
        docId,
        bizId: d.bizId,
        type: d.type,
        number: d.number,
        hasPostal: !!hash,
        createdAt: FV.serverTimestamp(),
        createdAtISO: iso(),
        openCount: 0,
        counts: {},
      });
      return { token, hasPostal: !!hash, created: true };
    });
  }

  /** Customer details changed (or a document was issued): keep the hash in step. */
  async function syncBillTo(docId, billTo) {
    const sec = await secrets.doc(docId).get();
    if (!sec.exists) return ensureLink(docId);
    const hash = postalHash(salt, postalOf(billTo || {}));
    if (sec.data().postalHash === hash) return { token: sec.data().token, changed: false };
    await secrets.doc(docId).update({ postalHash: hash, updatedAt: FV.serverTimestamp() });
    await links.doc(sec.data().token).update({ hasPostal: !!hash });
    return { token: sec.data().token, changed: true };
  }

  async function loadLink(token) {
    if (!TOKEN_RE.test(String(token || ""))) return null;
    const s = await links.doc(token).get();
    return s.exists ? { token, ref: s.ref, ...s.data() } : null;
  }

  /** The document a link shows: a revised invoice's old link shows the current version. */
  async function resolveDoc(docId) {
    let id = docId;
    let replacedFrom = null;
    for (let hop = 0; hop < 10; hop++) {
      const s = await docs.doc(id).get();
      if (!s.exists) return null;
      const d = s.data();
      if (d.status === "void" && d.replacedBy) {
        replacedFrom = replacedFrom || d.number;
        id = d.replacedBy;
        continue;
      }
      return { id, d: { ...d, discount: round2(d.discountValue ?? 0) }, replacedFrom };
    }
    return null;
  }

  async function paymentsOf(id, bizId) {
    const [a, b] = await Promise.all([
      db.collection("payments").where("bizId", "==", bizId).where("invoiceId", "==", id).get(),
      db.collection("payments").where("bizId", "==", bizId).where("docId", "==", id).get(),
    ]);
    const map = new Map();
    [...a.docs, ...b.docs].forEach((s) => map.set(s.id, { id: s.id, ...s.data() }));
    return [...map.values()]
      .filter((p) => !p.voided)
      .sort((x, y) => String(x.date || "").localeCompare(String(y.date || "")) || String(x.receiptNumber || "").localeCompare(String(y.receiptNumber || ""), undefined, { numeric: true }));
  }

  /** Everything about the resolved document that the page may need. */
  async function contextOf(link, r) {
    const [bizSnap, sec, payments] = await Promise.all([
      db.collection("businesses").doc(r.d.bizId).get(),
      secrets.doc(r.id).get(),
      paymentsOf(r.id, r.d.bizId),
    ]);
    // A revised invoice may not have its own link yet: create it (and its hash).
    let hash = sec.exists ? sec.data().postalHash : null;
    if (!sec.exists) {
      await ensureLink(r.id);
      hash = (await secrets.doc(r.id).get()).data().postalHash;
    }
    return { link, ...r, business: bizSnap.exists ? { id: bizSnap.id, ...bizSnap.data() } : { name: "" }, payments, hash };
  }

  function lockedView(ctx) {
    const d = ctx.d;
    return {
      state: "locked",
      business: publicBusiness(ctx.business),
      doc: {
        type: d.type,
        title: docTitle(d),
        quoteKind: d.quoteKind || null,
        number: d.number,
        issueDate: d.issueDate || "",
        dueDate: d.dueDate || "",
        validUntil: d.validUntil || "",
        status: d.status,
        subtotal: round2(d.subtotal),
        discount: d.discount,
        hst: round2(d.hst),
        hstRate: d.hstRate ?? 0.13,
        total: round2(d.total),
        amountPaid: round2(d.amountPaid),
        creditTotal: round2(d.creditTotal),
        balance: round2(d.balance),
        depositPct: Number(d.depositPct) || 0,
      },
      payments: ctx.payments.map((p) => ({ receiptNumber: p.receiptNumber || "", date: p.date || "", method: p.method || "", amount: round2(p.amount), kind: p.kind || "" })),
      replacedFrom: ctx.replacedFrom,
      canUnlock: !!ctx.hash,
    };
  }

  /** The customer's own timeline: issued, sent, first opened, payments. */
  async function activityOf(ctx) {
    const out = [{ atISO: ctx.d.issueDate || "", text: `${docTitle(ctx.d)} ${ctx.d.number} issued` }];
    const sends = await db.collection("sendLog").where("bizId", "==", ctx.d.bizId).where("docId", "==", ctx.id).get();
    sends.docs
      .map((s) => s.data())
      .filter((s) => s.kind !== "test" && s.status !== "failed")
      .forEach((s) =>
        out.push({
          atISO: s.sentAtISO || "",
          text: s.kind === "customer-request" ? `Copy sent to you by ${s.channel === "sms" ? "text" : "email"}` : `Sent to you by ${s.channel === "sms" ? "text" : "email"}`,
        })
      );
    if (ctx.link.firstOpenedAtISO) out.push({ atISO: ctx.link.firstOpenedAtISO, text: "First opened" });
    ctx.payments.forEach((p) => out.push({ atISO: p.date || "", text: `${p.kind === "deposit" ? "Deposit" : "Payment"} received: ${money(p.amount)} (receipt ${p.receiptNumber})` }));
    return out.filter((x) => x.atISO).sort((a, b) => a.atISO.localeCompare(b.atISO));
  }

  async function fullView(ctx, unlockValue) {
    const d = ctx.d;
    const [billSnap, credits, activity] = await Promise.all([
      docs.doc(ctx.id).collection("private").doc("billTo").get(),
      docs.where("bizId", "==", d.bizId).where("revisesDocId", "==", ctx.id).get(),
      activityOf(ctx),
    ]);
    const bill = billSnap.exists ? billSnap.data() : {};
    const base = lockedView(ctx);
    const b = ctx.business;
    const reviewable = d.type === "INVOICE" || d.type === "RECEIPT";
    return {
      ...base,
      state: "unlocked",
      unlock: unlockValue,
      doc: {
        ...base.doc,
        items: (d.items || []).map((i) => ({ desc: i.desc || "", qty: Number(i.qty) || 0, price: round2(i.price), taxable: i.taxable !== false })),
        notes: d.notes || "",
        promoLabel: d.promoLabel || "",
        vehicle: d.vehicle || null,
        paymentMethod: d.paymentMethod || null,
        creditReason: d.creditReason || "",
        revisesNumber: d.revisesNumber || null,
        replacesNumber: d.replacesNumber || null,
        convertedFromNumber: d.convertedFromNumber || null,
        convertedToNumber: d.convertedToNumber || null,
        billTo: { clientName: bill.clientName || "", address: bill.address || "", email: bill.email || "", phone: bill.phone || "" },
      },
      creditNotes: credits.docs
        .map((s) => s.data())
        .filter((c) => c.status !== "void")
        .map((c) => ({ number: c.number, issueDate: c.issueDate || "", total: round2(c.total), status: c.status })),
      contact: { email: maskEmail(bill.email), phone: normalizePhoneDep(bill.phone) ? maskPhone(bill.phone) : "" },
      review: reviewable ? { google: b.googleReviewUrl || "", homestars: b.homestarsUrl || "" } : { google: "", homestars: "" },
      activity,
    };
  }
  const normalizePhoneDep = (p) => (deps.normalizePhone || normalizePhone)(p);

  /** One activity entry; admin views are never logged. */
  async function logEvent(link, type, docId, ua) {
    const dev = deviceOf(ua);
    const at = iso();
    const upd = { [`counts.${type}`]: FV.increment(1), lastEventAtISO: at };
    if (type === "open") {
      upd.openCount = FV.increment(1);
      upd.lastOpenedAtISO = at;
      if (!link.firstOpenedAtISO) upd.firstOpenedAtISO = at;
    }
    await link.ref.update(upd);
    // Keep the event list readable if a link is opened very often.
    if (type === "open" && (link.openCount || 0) >= 500) return;
    await link.ref.collection("events").add({
      type,
      bizId: link.bizId,
      docId,
      linkDocId: link.docId,
      at: FV.serverTimestamp(),
      atISO: at,
      device: dev.type,
      os: dev.os,
      browser: dev.browser,
      bot: dev.bot,
    });
  }

  // ---------------------------------------------------------------- actions

  async function open(token) {
    const link = await loadLink(token);
    if (!link) return { error: { status: 404, body: { error: "not_found" } } };
    const r = await resolveDoc(link.docId);
    if (!r) return { error: { status: 404, body: { error: "not_found" } } };
    return { link, r };
  }

  async function view({ token, unlock, admin, ua }) {
    const o = await open(token);
    if (o.error) return o.error;
    if (!admin) await logEvent(o.link, "open", o.r.id, ua);
    // A voided document shows that and nothing else.
    if (o.r.d.status === "void") return { status: 200, body: { state: "voided" } };
    const ctx = await contextOf(o.link, o.r);
    if (unlock && verifyUnlock(salt, unlock, token, ctx.id, ctx.hash, now())) {
      return { status: 200, body: await fullView(ctx, unlock) };
    }
    return { status: 200, body: { ...lockedView(ctx), unlockExpired: !!unlock } };
  }

  async function unlock({ token, postal, admin, ua }) {
    const o = await open(token);
    if (o.error) return o.error;
    if (o.r.d.status === "void") return { status: 200, body: { state: "voided" } };
    const ctx = await contextOf(o.link, o.r);
    if (!ctx.hash) return { status: 409, body: { error: "no_postal" } };

    const t = now();
    const attempt = await db.runTransaction(async (tx) => {
      const s = await tx.get(o.link.ref);
      const fails = (s.data().unlockFails || []).filter((x) => x > t - DAY);
      const hourFails = fails.filter((x) => x > t - HOUR);
      if (hourFails.length >= LIMITS.unlockPerHour || fails.length >= LIMITS.unlockPerDay) {
        const until = hourFails.length >= LIMITS.unlockPerHour ? Math.min(...hourFails) + HOUR : Math.min(...fails) + DAY;
        return { blocked: true, retryMinutes: Math.max(1, Math.ceil((until - t) / 60000)) };
      }
      const ok = sameString(postalHash(salt, postal), ctx.hash);
      tx.update(o.link.ref, { unlockFails: ok ? [] : [...fails, t].slice(-LIMITS.unlockPerDay) });
      return { ok, triesLeft: Math.max(0, Math.min(LIMITS.unlockPerHour - hourFails.length, LIMITS.unlockPerDay - fails.length) - 1) };
    });
    if (attempt.blocked) return { status: 429, body: { error: "too_many", retryMinutes: attempt.retryMinutes } };
    if (!admin) await logEvent(o.link, attempt.ok ? "unlock_ok" : "unlock_fail", ctx.id, ua);
    if (!attempt.ok) return { status: 403, body: { error: "wrong_postal", triesLeft: attempt.triesLeft } };
    const value = signUnlock(salt, token, ctx.id, ctx.hash, t + UNLOCK_DAYS * DAY);
    return { status: 200, body: await fullView(ctx, value) };
  }

  /** Email or text the document to the contact on file (never a typed-in one). */
  async function sendToMe({ token, unlock: unlockValue, channel, admin, ua }) {
    const o = await open(token);
    if (o.error) return o.error;
    if (o.r.d.status === "void") return { status: 410, body: { error: "voided" } };
    const ctx = await contextOf(o.link, o.r);
    if (!verifyUnlock(salt, unlockValue, token, ctx.id, ctx.hash, now())) return { status: 401, body: { error: "locked" } };
    const billSnap = await docs.doc(ctx.id).collection("private").doc("billTo").get();
    const bill = billSnap.exists ? billSnap.data() : {};
    const phone = normalizePhoneDep(bill.phone);
    const sender = senderOf(ctx.business);
    if (channel === "email" && !validEmail(bill.email)) return { status: 409, body: { error: "no_email" } };
    if (channel === "email" && !sender) return { status: 409, body: { error: "no_sender" } };
    if (channel === "sms" && !phone) return { status: 409, body: { error: "no_phone" } };
    if (channel !== "email" && channel !== "sms") return { status: 400, body: { error: "bad_request" } };

    // At most a few per day per link.
    const t = now();
    const allowed = await db.runTransaction(async (tx) => {
      const s = await tx.get(o.link.ref);
      const sends = s.data().sends || {};
      const recent = (sends[channel] || []).filter((x) => x > t - DAY);
      if (recent.length >= LIMITS.sendsPerDay) return false;
      tx.update(o.link.ref, { [`sends.${channel}`]: [...recent, t] });
      return true;
    });
    if (!allowed) return { status: 429, body: { error: "too_many_sends" } };

    const m = renderMessages({ business: ctx.business, doc: ctx.d, link: linkUrl(token), customerName: bill.clientName });
    const log = {
      kind: "customer-request",
      bizId: ctx.d.bizId,
      docId: ctx.id,
      paymentId: null,
      number: ctx.d.number,
      pdfVersion: ctx.d.pdfVersion || 0,
      linkToken: token,
      sentAt: FV.serverTimestamp(),
      sentAtISO: iso(),
      sentBy: null,
      sentByEmail: "customer (from the link)",
    };

    if (channel === "email") {
      const message = {
        subject: m.subject,
        text: m.emailText,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1e293b">${esc(m.emailText).replace(/\n/g, "<br>")}</div>`,
      };
      // The PDF stored at the last send, if it still matches the document.
      let attached = false;
      if (ctx.d.storagePath && ctx.d.pdfFingerprint && ctx.d.pdfFingerprint === pdfFingerprint(ctx.d) && bucket) {
        try {
          const [buf] = await bucket.file(ctx.d.storagePath).download();
          const content = buf.toString("base64");
          if (content.length <= MAX_ATTACHMENT_B64) {
            message.attachments = [{ filename: `${ctx.d.number}.pdf`, content, encoding: "base64", contentType: "application/pdf" }];
            attached = true;
          }
        } catch (e) {
          (deps.log || (() => {}))("PDF attach failed", e.message);
        }
      }
      const mailRef = db.collection("mail").doc();
      await mailRef.set({ bizId: ctx.d.bizId, to: bill.email.trim(), from: sender.from, replyTo: sender.replyTo, message });
      await db.collection("sendLog").add({
        ...log,
        channel: "email",
        to: bill.email.trim(),
        subject: m.subject,
        storagePath: attached ? ctx.d.storagePath : null,
        pdfAttached: attached,
        mailId: mailRef.id,
      });
    } else {
      let status = "sent";
      let error = "";
      try {
        await deps.sendSms(phone, m.sms);
      } catch (e) {
        status = "failed";
        error = String(e.message || e).slice(0, 300);
      }
      await db.collection("sendLog").add({ ...log, channel: "sms", to: phone, text: m.sms, status, error });
      if (status === "failed") return { status: 502, body: { error: "send_failed" } };
    }
    if (!admin) await logEvent(o.link, channel === "email" ? "email_me" : "text_me", ctx.id, ua);
    return { status: 200, body: { ok: true, to: channel === "email" ? maskEmail(bill.email) : maskPhone(bill.phone) } };
  }

  async function track({ token, event, admin, ua }) {
    if (!TRACKED.includes(event)) return { status: 400, body: { error: "bad_request" } };
    const o = await open(token);
    if (o.error) return o.error;
    if (!admin) await logEvent(o.link, event, o.r.id, ua);
    return { status: 200, body: { ok: true } };
  }

  /** Public endpoint: { action, token, ... } -> { status, body }. */
  async function handle(body, ua) {
    const b = body && typeof body === "object" ? body : {};
    const common = { token: String(b.token || ""), admin: b.admin === true, ua };
    switch (b.action) {
      case "view":
        return view({ ...common, unlock: b.unlock ? String(b.unlock) : "" });
      case "unlock":
        return unlock({ ...common, postal: String(b.postal || "").slice(0, 20) });
      case "emailMe":
        return sendToMe({ ...common, unlock: String(b.unlock || ""), channel: "email" });
      case "textMe":
        return sendToMe({ ...common, unlock: String(b.unlock || ""), channel: "sms" });
      case "track":
        return track({ ...common, event: String(b.event || "") });
      default:
        return { status: 400, body: { error: "bad_request" } };
    }
  }

  /** Admin: text a document (or a payment receipt on it). Logged either way. */
  async function adminSendText({ docId, paymentId, to, text, pdfVersion }, who) {
    const r = await docs.doc(docId).get();
    const d = r.data();
    const phone = normalizePhoneDep(to);
    if (!phone) throw new Error("bad_phone");
    const body = String(text || "").trim();
    if (!body || body.length > 1200) throw new Error("bad_text");
    let number = d.number;
    if (paymentId) {
      const p = await db.collection("payments").doc(String(paymentId)).get();
      if (!p.exists || p.data().bizId !== d.bizId) throw new Error("bad_payment");
      number = p.data().receiptNumber;
    }
    const sec = await secrets.doc(docId).get();
    let status = "sent";
    let error = "";
    try {
      await deps.sendSms(phone, body);
    } catch (e) {
      status = "failed";
      error = String(e.message || e).slice(0, 300);
    }
    await db.collection("sendLog").add({
      channel: "sms",
      kind: "transactional",
      bizId: d.bizId,
      docId,
      paymentId: paymentId || null,
      number,
      to: phone,
      text: body,
      pdfVersion: Number(pdfVersion) || d.pdfVersion || 0,
      linkToken: sec.exists ? sec.data().token : null,
      status,
      error,
      sentAt: FV.serverTimestamp(),
      sentAtISO: iso(),
      sentBy: who.uid,
      sentByEmail: who.email,
    });
    return { ok: status === "sent", status, error, to: phone };
  }

  return { ensureLink, syncBillTo, handle, adminSendText, linkUrl };
}

// ------------------------------------------------------------------ Firebase wiring

let coreCache = null;
function core() {
  if (!coreCache) {
    coreCache = makeCore({
      db: getFirestore(),
      FieldValue,
      bucket: getStorage().bucket(),
      sendSms,
      normalizePhone,
      salt: LINK_SALT.value(),
      siteUrl: SITE_URL.value(),
      log: (msg, detail) => logger.warn(msg, { detail }),
    });
  }
  return coreCache;
}

/** The site (and its www twin) plus local development may call the API. */
function allowedOrigin(origin) {
  const site = String(SITE_URL.value() || "").replace(/\/+$/, "");
  const www = site.replace("://", "://www.");
  if (origin === site || origin === www) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(origin || ""));
}

exports.docLink = onRequest(
  { region: REGION, secrets: [LINK_SALT, SMSGATE_USERNAME, SMSGATE_PASSWORD], maxInstances: 10, timeoutSeconds: 60, memory: "256MiB" },
  async (req, res) => {
    const origin = req.get("origin") || "";
    if (allowedOrigin(origin)) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Vary", "Origin");
    }
    res.set("Cache-Control", "no-store");
    if (req.method === "OPTIONS") {
      res.set("Access-Control-Allow-Methods", "POST");
      res.set("Access-Control-Allow-Headers", "Content-Type");
      res.status(204).send("");
      return;
    }
    if (req.method !== "POST") {
      res.status(405).json({ error: "method" });
      return;
    }
    // Sent as text/plain (no CORS preflight); parse it here.
    let body = req.body;
    if (Buffer.isBuffer(body)) body = body.toString("utf8");
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    try {
      const out = await core().handle(body, req.get("user-agent"));
      res.status(out.status || 200).json(out.body);
    } catch (e) {
      logger.error("docLink failed", { action: body && body.action, error: e.message });
      res.status(500).json({ error: "server" });
    }
  }
);

exports.docLinkAdmin = onCall(
  { region: REGION, secrets: [LINK_SALT, SMSGATE_USERNAME, SMSGATE_PASSWORD], maxInstances: 5 },
  async (request) => {
    const { action, docId } = request.data || {};
    const snap = await getFirestore().collection("documents").doc(String(docId || "x")).get();
    if (!snap.exists) throw new HttpsError("not-found", "Document not found.");
    const bizId = snap.data().bizId;
    if (!bizId) throw new HttpsError("failed-precondition", "Old records get customer links after the data cleanup.");
    const email = await assertBizAccess(request.auth, bizId);
    const c = core();
    if (action === "ensure") {
      const l = await c.ensureLink(docId);
      return { token: l.token, hasPostal: l.hasPostal, url: c.linkUrl(l.token) };
    }
    if (action === "sendText") {
      try {
        const r = await c.adminSendText(request.data, { uid: request.auth.uid, email });
        logger.info("Document text", { docId, status: r.status, by: email });
        if (!r.ok) throw new HttpsError("unavailable", `The text did not go out: ${r.error}`);
        return r;
      } catch (e) {
        if (e instanceof HttpsError) throw e;
        const msg = { bad_phone: "Enter a valid 10-digit phone number.", bad_text: "The message is empty or too long.", bad_payment: "Payment not found." }[e.message];
        throw new HttpsError("invalid-argument", msg || e.message);
      }
    }
    throw new HttpsError("invalid-argument", "Unknown action.");
  }
);

// New document (its billTo is written with it) or edited customer details.
exports.docLinkBillTo = onDocumentWritten(
  { document: "documents/{docId}/private/billTo", region: REGION, secrets: [LINK_SALT], retry: true, maxInstances: 5 },
  async (event) => {
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after) return;
    try {
      await core().syncBillTo(event.params.docId, after);
    } catch (e) {
      if (e.message === "legacy" || e.message === "not_found") return;
      throw e;
    }
  }
);

// For the tests (tests/admin-harness/doclinks.test.mjs).
exports._docLinksTest = { makeCore, deviceOf, postalOf, postalHash, signUnlock, verifyUnlock, pdfFingerprint, newToken, TOKEN_RE, LIMITS };

// src/js/admin/mail.js
// Transactional email (invoices, quotes, receipts) through the existing
// Firebase "Trigger Email" extension: a document in "mail" is picked up and
// sent via the Gmail SMTP account. Every send is logged in "sendLog".
// Transactional email does not need CASL marketing consent.
import { collection, doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { db } from "../firebase.js";
import { currentUser } from "../adminAuth.js";
import { pdfBase64 } from "./pdf.js";

/**
 * The sender comes from the business's email settings (Settings > Businesses):
 * From name + address and reply-to. Nothing is hard-coded. Gmail only sends as
 * an address set up under "Send mail as" on the SMTP account; otherwise Gmail
 * replaces the From address with the account's own.
 */
export function senderOf(business) {
  const address = String(business?.emailFromAddress || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw new Error(`${business?.name || "This business"} has no From email address yet. Set it in Settings > Businesses > Email.`);
  }
  const name = String(business.emailFromName || business.name || "").replace(/"/g, "");
  return { from: name ? `"${name}" <${address}>` : address, replyTo: String(business.replyTo || "").trim() || address, address };
}
// Firestore documents are limited to 1 MB; PDFs here are ~150-250 KB.
const MAX_ATTACHMENT_B64 = 900 * 1024;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function defaultEmail({ business, title, number, customerName, balanceLine }) {
  const hi = customerName ? `Hi ${customerName.split(" ")[0]},` : "Hi,";
  const text = [
    hi,
    "",
    `Please find your ${title.toLowerCase()} ${number} from ${business.name} attached.`,
    balanceLine || "",
    "",
    "Thank you for your business!",
    "",
    business.name,
    [business.phone, business.website].filter(Boolean).join(" | "),
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n");
  return { subject: `${business.name} - ${title} ${number}`, text };
}

/**
 * Queue an email with the PDF attached and log it.
 * ref: { docId, paymentId?, number, pdfVersion, storagePath, linkToken? }
 */
export async function sendPdfEmail({ business, to, subject, text, pdf, filename, ref }) {
  const user = currentUser();
  if (!user) throw new Error("Not signed in.");
  const email = String(to || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");

  const sender = senderOf(business);
  const content = pdfBase64(pdf);
  if (content.length > MAX_ATTACHMENT_B64) throw new Error("PDF is too large to email.");

  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#1e293b">${esc(text).replace(/\n/g, "<br>")}</div>`;

  const batch = writeBatch(db);
  const mailRef = doc(collection(db, "mail"));
  batch.set(mailRef, {
    bizId: business.id, // per-business access (security rules); ignored by the extension
    to: email,
    from: sender.from,
    replyTo: sender.replyTo,
    message: {
      subject,
      text,
      html,
      attachments: [{ filename, content, encoding: "base64", contentType: "application/pdf" }],
    },
  });
  const logRef = doc(collection(db, "sendLog"));
  batch.set(logRef, {
    channel: "email",
    kind: "transactional",
    bizId: business.id,
    docId: ref.docId,
    paymentId: ref.paymentId || null,
    number: ref.number,
    to: email,
    subject,
    pdfVersion: ref.pdfVersion,
    storagePath: ref.storagePath,
    linkToken: ref.linkToken || null, // customer link in the message (/d/{token})
    mailId: mailRef.id,
    sentAt: serverTimestamp(),
    sentAtISO: new Date().toISOString(),
    sentBy: user.uid,
    sentByEmail: user.email,
  });
  await batch.commit();
  return { mailId: mailRef.id };
}

/** Delivery state written back by the extension: PENDING / PROCESSING / SUCCESS / ERROR. */
export async function deliveryState(mailId) {
  const snap = await getDoc(doc(db, "mail", mailId));
  const d = snap.exists() ? snap.data().delivery : null;
  return d ? { state: d.state, error: d.error || "" } : { state: "PENDING", error: "" };
}

/**
 * Settings > Businesses > "Send test email": a short email with the business's
 * sender settings, logged like any other send. Returns { mailId, from }.
 */
export async function sendTestEmail(business, to) {
  const user = currentUser();
  const sender = senderOf(business);
  const email = String(to || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address to send the test to.");
  const text = `This is a test email from the ${business.name} admin.\n\nIt was sent as: ${sender.from}\nReplies go to: ${sender.replyTo}\n\nIf the "From" line in your email app shows a different address, Gmail is not set up to send as ${sender.address} yet (Gmail settings > Accounts > Send mail as).`;
  const batch = writeBatch(db);
  const mailRef = doc(collection(db, "mail"));
  batch.set(mailRef, { bizId: business.id, to: email, from: sender.from, replyTo: sender.replyTo, message: { subject: `Test email from ${business.name}`, text } });
  batch.set(doc(collection(db, "sendLog")), {
    channel: "email",
    kind: "test",
    bizId: business.id,
    docId: null,
    number: null,
    to: email,
    subject: `Test email from ${business.name}`,
    mailId: mailRef.id,
    sentAt: serverTimestamp(),
    sentAtISO: new Date().toISOString(),
    sentBy: user.uid,
    sentByEmail: user.email,
  });
  await batch.commit();
  return { mailId: mailRef.id, from: sender.from };
}

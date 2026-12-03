/**
 * Text messages through SMSGate (api.sms-gate.app), shared by the lead
 * auto-texts (index.js) and the customer document links (docLinks.js).
 *
 * Secrets (never in code):
 *   firebase functions:secrets:set SMSGATE_USERNAME
 *   firebase functions:secrets:set SMSGATE_PASSWORD
 *   firebase functions:secrets:set OWNER_PHONE   (lead alerts, backup failures)
 */
const { defineSecret } = require("firebase-functions/params");

const SMSGATE_USERNAME = defineSecret("SMSGATE_USERNAME");
const SMSGATE_PASSWORD = defineSecret("SMSGATE_PASSWORD");
const OWNER_PHONE = defineSecret("OWNER_PHONE");

const SMSGATE_URL = "https://api.sms-gate.app/3rdparty/v1/messages";

/** Digits only -> E.164 (+1XXXXXXXXXX), or null if it isn't a NANP number. */
function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

async function sendSms(phone, text) {
  const auth = Buffer.from(
    `${SMSGATE_USERNAME.value()}:${SMSGATE_PASSWORD.value()}`
  ).toString("base64");

  const res = await fetch(SMSGATE_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ textMessage: { text }, phoneNumbers: [phone] }),
    signal: AbortSignal.timeout(20000),
  });

  const body = await res.text();
  if (!res.ok) throw new Error(`SMSGate HTTP ${res.status}: ${body}`);
  return body;
}

module.exports = { SMSGATE_USERNAME, SMSGATE_PASSWORD, OWNER_PHONE, normalizePhone, sendSms };

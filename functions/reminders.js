/**
 * Daily reminders (08:00 Toronto), texts to the owner only, never to customers:
 *   1. Recurring expenses: creates the draft expense for each period due
 *      (expenses/rec_{recurringId}_{period}, "Needs receipt"; not counted
 *      until confirmed in the admin). A period is never created twice.
 *   2. HST deadlines: a text 30 and 7 days before each payment / filing date
 *      (per HST number; settings in Admin > Settings > business).
 *   3. Overdue balances: one short text on Mondays.
 * Each text is logged in reminderLog/{key} first, so it is sent once.
 * Date logic: reminderLogic.js (generated from src/js/admin/reminders.js).
 */
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { SMSGATE_USERNAME, SMSGATE_PASSWORD, OWNER_PHONE, normalizePhone, sendSms } = require("./sms.js");
const { hstReminders, overdueInvoices, overdueText, recurringDraft, recurringDraftId, recurringDue } = require("./reminderLogic.js");

const REGION = "northamerica-northeast2";
const TIME_ZONE = "America/Toronto";
const ALREADY_EXISTS = 6;

const localDate = (ms) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay(); // 1 = Monday

/**
 * deps: { db (admin Firestore), sendText(text), now() ms }
 * -> { today, drafts, texts: [keys sent], skipped: [keys already sent], errors }
 */
function makeReminders({ db, sendText, now = () => Date.now() }) {
  const created = () => ({ createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdBy: "reminders", updatedBy: "reminders" });

  /**
   * Send once per key: the log entry is claimed first (create fails if it
   * exists). A failed send is marked "failed" and retried on the next run.
   */
  async function sendOnce(key, text, kind, result) {
    const ref = db.collection("reminderLog").doc(key);
    const claimed = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (s.exists && s.data().status !== "failed") return false;
      if (s.exists) tx.update(ref, { status: "sending", text, attempts: (s.data().attempts || 1) + 1, updatedAt: FieldValue.serverTimestamp() });
      else tx.create(ref, { kind, text, status: "sending", attempts: 1, ...created() });
      return true;
    });
    if (!claimed) return result.skipped.push(key);
    try {
      await sendText(text);
      await ref.update({ status: "sent", sentAtISO: new Date(now()).toISOString(), updatedAt: FieldValue.serverTimestamp() });
      result.texts.push(key);
    } catch (e) {
      await ref.update({ status: "failed", error: String(e.message).slice(0, 300), updatedAt: FieldValue.serverTimestamp() }).catch(() => {});
      result.errors.push(`${key}: ${e.message}`);
    }
  }

  async function recurringDrafts(today, result) {
    const snap = await db.collection("recurringExpenses").get();
    for (const d of snap.docs) {
      const r = { id: d.id, ...d.data() };
      if (r.voided) continue;
      for (const p of recurringDue(r, today)) {
        try {
          await db.collection("expenses").doc(recurringDraftId(r, p.period)).create({ ...recurringDraft(r, p), ...created() });
          result.drafts += 1;
        } catch (e) {
          if (e.code !== ALREADY_EXISTS) result.errors.push(`draft ${r.id} ${p.period}: ${e.message}`);
        }
      }
    }
  }

  async function overdueRows(today) {
    const snap = await db.collection("documents").where("type", "==", "INVOICE").get();
    const rows = overdueInvoices(snap.docs.map((d) => ({ id: d.id, ...d.data() })), today);
    for (const r of rows) {
      const b = await db.collection("documents").doc(r.id).collection("private").doc("billTo").get();
      r.clientName = (b.exists && b.data().clientName) || "";
    }
    return rows;
  }

  async function run() {
    const today = localDate(now());
    const result = { today, drafts: 0, texts: [], skipped: [], errors: [] };

    await recurringDrafts(today, result).catch((e) => result.errors.push(`recurring: ${e.message}`));

    try {
      const businesses = (await db.collection("businesses").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
      for (const r of hstReminders(businesses, today)) await sendOnce(r.key, r.text, "hst", result);
    } catch (e) {
      result.errors.push(`hst: ${e.message}`);
    }

    if (weekday(today) === 1) {
      try {
        const text = overdueText(await overdueRows(today));
        if (text) await sendOnce(`overdue_${today}`, text, "overdue", result);
      } catch (e) {
        result.errors.push(`overdue: ${e.message}`);
      }
    }
    return result;
  }

  return { run };
}

exports.remindersDaily = onSchedule(
  {
    schedule: "0 8 * * *",
    timeZone: TIME_ZONE,
    region: REGION,
    secrets: [SMSGATE_USERNAME, SMSGATE_PASSWORD, OWNER_PHONE],
    timeoutSeconds: 300,
    maxInstances: 1,
    retryCount: 0,
  },
  async () => {
    const r = await makeReminders({
      db: getFirestore(),
      sendText: async (text) => {
        const phone = normalizePhone(OWNER_PHONE.value());
        if (!phone) throw new Error("OWNER_PHONE is not a valid number");
        await sendSms(phone, text);
      },
    }).run();
    if (r.errors.length) logger.error("Reminders finished with errors", r);
    else logger.info("Reminders", r);
  }
);

exports._remindersTest = { makeReminders, localDate, weekday };

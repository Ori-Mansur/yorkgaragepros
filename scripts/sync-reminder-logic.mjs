// scripts/sync-reminder-logic.mjs
// Writes functions/reminderLogic.js (CommonJS) from src/js/admin/reminders.js,
// so the daily reminder function uses exactly the same date logic as the admin
// screens. Run after changing src/js/admin/reminders.js:
//   node scripts/sync-reminder-logic.mjs
// tests/admin-harness/reminders.test.mjs fails if the copy is out of date.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
export const SRC = fileURLToPath(new URL("src/js/admin/reminders.js", root));
export const OUT = fileURLToPath(new URL("functions/reminderLogic.js", root));

export function toCommonJs(src) {
  const body = src.replace(/\r\n/g, "\n");
  if (/^import /m.test(body)) throw new Error("reminders.js must stay free of imports.");
  const names = [...body.matchAll(/^export (?:const|function) ([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
  return [
    "// GENERATED from src/js/admin/reminders.js by scripts/sync-reminder-logic.mjs. Do not edit here.",
    '"use strict";',
    body.replace(/^export (const|function) /gm, "$1 ").trimEnd(),
    "",
    `module.exports = { ${names.join(", ")} };`,
    "",
  ].join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(OUT, toCommonJs(readFileSync(SRC, "utf8")));
  console.log("Wrote", OUT);
}

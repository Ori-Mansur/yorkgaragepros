// Phone check for admin screens (local harness only).
//   node tests/admin-harness/phone-check.mjs http://localhost:4398 OUT_DIR /admin/ygp/expenses/ ...
// Emulates a 390px phone in headless Chrome and reports, per page: sideways
// scrolling (and which elements stick out), tap targets under 40px tall,
// error messages on the page and console errors. Saves a screenshot per page.
import { spawn } from "node:child_process";
import fs from "node:fs";

const [base, outDir, ...paths] = process.argv.slice(2);
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = `${outDir}/chrome-profile`;
fs.mkdirSync(outDir, { recursive: true });
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=9334", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws;
for (let i = 0; i < 60 && !ws; i++) {
  try {
    const p = (await (await fetch("http://127.0.0.1:9334/json")).json()).find((x) => x.type === "page");
    if (p) ws = new WebSocket(p.webSocketDebuggerUrl);
  } catch {}
  await sleep(250);
}
// The socket may already be open by now (it connects during the loop's wait).
if (ws.readyState !== WebSocket.OPEN) await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
let errors = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) (pending.get(m.id)(m.result || m.error), pending.delete(m.id));
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.split("\n")[0] || m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value || a.description || "").join(" ").split("\n")[0]);
});
// Every browser command gives up after 20 s instead of hanging the run.
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
    setTimeout(() => pending.has(i) && (pending.delete(i), r({ error: "timeout" })), 20000);
  });
await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: true });

const AUDIT = `(() => {
  const vw = innerWidth;
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const name = (el) => (el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/ +/).slice(0, 2).join(".") : "") + " '" + (el.innerText || el.value || el.placeholder || "").trim().slice(0, 30) + "'");
  const wide = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 && !el.closest(".more-list")) wide.push(name(el) + " right=" + Math.round(r.right));
  }
  const small = [];
  for (const el of document.querySelectorAll("button, a.adm-btn, select, input:not([type=checkbox]):not([type=file]), textarea, label.adm-btn")) {
    if (!vis(el) || el.closest(".admin-bar")) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 40) small.push(name(el) + " h=" + Math.round(r.height));
  }
  const bad = [...document.querySelectorAll(".adm-msg.bad, .banner.bad, .gate-error")].filter(vis).map((e) => e.innerText.trim().slice(0, 120));
  return { scrollW: document.documentElement.scrollWidth, vw, wide: wide.slice(0, 6), wideCount: wide.length, small: small.slice(0, 6), smallCount: small.length, bad, h: document.documentElement.scrollHeight };
})()`;

const results = [];
for (const path of paths) {
  errors = [];
  await send("Page.navigate", { url: base + path });
  await sleep(5000);
  const r = (await send("Runtime.evaluate", { expression: AUDIT, returnByValue: true })).result?.value;
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: 390, height: Math.min(r?.h || 844, 4000), scale: 1 } });
  const file = `${outDir}/${path.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "root"}.png`;
  if (shot?.data) fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  // Guard against false passes: the page must really be a 390px admin page.
  if (!path.startsWith("/admin")) errors.push(`bad path "${path}" (on Git Bash set MSYS_NO_PATHCONV=1)`);
  if (r && r.vw !== 390) errors.push(`viewport is ${r.vw}px, not 390px`);
  const ok = r && r.scrollW <= r.vw + 1 && !r.smallCount && !r.bad.length && !errors.length;
  results.push({ path, ok, ...r, errors: errors.slice(0, 4), file });
  console.log(`${ok ? "PASS" : "FAIL"} ${path}  width ${r?.scrollW}/${r?.vw}  small:${r?.smallCount}  sideways:${r?.wideCount}${r?.bad?.length ? "  msg: " + r.bad.join(" | ") : ""}${errors.length ? "  console: " + errors.slice(0, 2).join(" | ") : ""}`);
  if (!ok) {
    for (const w of r?.wide || []) console.log("    wide  " + w);
    for (const s of r?.small || []) console.log("    small " + s);
  }
}
fs.writeFileSync(`${outDir}/results.json`, JSON.stringify(results, null, 2));
ws.close();
chrome.kill();
process.exit(0);

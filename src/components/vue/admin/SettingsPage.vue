<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Settings</h2>
          <span class="sub-brand">Businesses, document numbering, admins and file links</span>
        </div>
      </header>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <!-- ===== Numbering ===== -->
      <section class="section-group">
        <label class="section-label">Document numbering</label>
        <p class="muted" style="margin-top: 0">
          Each sequence is set up once. After that numbers are assigned automatically when a document is saved, always +1,
          and can never be changed or reused. Prefix can be blank; padding adds leading zeros (7 gives 0000046, like Wix).
          For The Car Matcher, enter a starting number after the highest Wix number.
        </p>
        <div v-for="b in businessList" :key="b.id" style="margin-bottom: 18px">
          <strong>{{ b.name }}</strong>
          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead><tr><th>Type</th><th>Prefix</th><th>Padding</th><th>Next number</th><th>Looks like</th><th>Existing records</th><th></th></tr></thead>
              <tbody>
                <tr v-for="t in TYPES" :key="t">
                  <td>{{ DOC_TYPES[t] }}</td>
                  <template v-if="counters[`${b.id}_${t}`]">
                    <td>{{ counters[`${b.id}_${t}`].prefix || "(none)" }}</td>
                    <td>{{ counters[`${b.id}_${t}`].pad || "—" }}</td>
                    <td colspan="2"><strong>{{ fmt(counters[`${b.id}_${t}`]) }}</strong></td>
                  </template>
                  <template v-else>
                    <td><input v-model.trim="draft[`${b.id}_${t}`].prefix" placeholder="(none)" style="width: 90px" /></td>
                    <td><input type="number" min="0" max="10" v-model.number="draft[`${b.id}_${t}`].pad" style="width: 70px" /></td>
                    <td><input type="number" min="1" v-model.number="draft[`${b.id}_${t}`].next" style="width: 110px" /></td>
                    <td class="muted">{{ fmt(draft[`${b.id}_${t}`]) }}</td>
                  </template>
                  <td>
                    <template v-if="scan[b.prefixes?.[t]]?.count">
                      {{ scan[b.prefixes[t]].count }} found, highest {{ b.prefixes[t] }}-{{ scan[b.prefixes[t]].highest }}
                      <div v-if="scan[b.prefixes[t]].outliers.length" class="adm-msg bad" style="margin: 6px 0 0; font-size: 12px">
                        Unusual numbers {{ scan[b.prefixes[t]].outliers.map((n) => `${b.prefixes[t]}-${n}`).join(", ") }}
                        look like the old random fallback, so they are ignored. The data cleanup phase will review them.
                      </div>
                    </template>
                    <span v-else class="muted">none</span>
                  </td>
                  <td>
                    <span v-if="counters[`${b.id}_${t}`]" class="badge paid">set up</span>
                    <button v-else class="adm-btn small primary" :disabled="busy" @click="setupCounter(b, t)">Set up</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- ===== Businesses ===== -->
      <section class="section-group">
        <label class="section-label">Businesses</label>
        <div class="adm-row" style="margin-bottom: 14px">
          <button v-for="b in businessList" :key="b.id" class="adm-btn" :class="{ primary: editId === b.id }" @click="editBusiness(b.id)">
            {{ b.name }}
          </button>
        </div>
        <div v-if="edit" class="adm-stack">
          <div class="grid-layout">
            <label class="input-wrapper"><span class="field-hint">Display name</span><input v-model="edit.name" /></label>
            <label class="input-wrapper"><span class="field-hint">Legal / registered name</span><input v-model="edit.legalName" /></label>
            <label class="input-wrapper"><span class="field-hint">HST number</span><input v-model="edit.hstNumber" /></label>
            <label class="input-wrapper"><span class="field-hint">Phone</span><input v-model="edit.phone" /></label>
            <label class="input-wrapper"><span class="field-hint">Email shown on documents</span><input v-model="edit.email" /></label>
            <label class="input-wrapper"><span class="field-hint">Customer replies go to</span><input v-model="edit.replyTo" /></label>
            <label class="input-wrapper"><span class="field-hint">Website</span><input v-model="edit.website" /></label>
            <label class="input-wrapper"><span class="field-hint">Address</span><input v-model="edit.address" /></label>
            <label class="input-wrapper"><span class="field-hint">Logo (path on this site)</span><input v-model="edit.logoUrl" placeholder="/logo.png" /></label>
            <label class="input-wrapper"><span class="field-hint">Accent colour</span><input v-model="edit.colorPrimary" placeholder="#f59e0b" /></label>
            <label class="input-wrapper"><span class="field-hint">Header colour</span><input v-model="edit.colorDark" placeholder="#1e293b" /></label>
            <label class="input-wrapper"><span class="field-hint">Default deposit %</span><input type="number" v-model.number="edit.defaultDepositPct" /></label>
            <label class="input-wrapper"><span class="field-hint">Google review link</span><input v-model="edit.googleReviewUrl" placeholder="https://g.page/r/..." /></label>
            <label class="input-wrapper"><span class="field-hint">HomeStars profile link</span><input v-model="edit.homestarsUrl" /></label>
          </div>
          <label class="input-wrapper"><span class="field-hint">Default notes on new documents</span><textarea v-model="edit.defaultNotes" rows="2"></textarea></label>
          <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="edit.active" /> Active</label>
          <p class="muted" style="font-size: 12px">
            Number formats are set per type under Document numbering above.
          </p>
          <button class="adm-btn primary" :disabled="busy" @click="saveBiz">Save {{ edit.name }}</button>
        </div>
      </section>

      <!-- ===== Admins ===== -->
      <section class="section-group">
        <label class="section-label">Admins</label>
        <p class="muted" style="margin-top: 0">
          People who can sign in to this admin with Google. {{ OWNER_EMAIL }} (owner) always has access.
        </p>
        <div v-for="a in admins" :key="a.id" class="adm-row" style="padding: 6px 0">
          <span>{{ a.id }}</span>
          <span class="muted" style="font-size: 12px">added {{ a.addedAtISO?.slice(0, 10) }}</span>
          <button class="adm-btn small danger" :disabled="busy" @click="removeAdmin(a.id)">Remove</button>
        </div>
        <div class="adm-row" style="margin-top: 10px">
          <input v-model="newAdmin" type="email" placeholder="partner@gmail.com" style="min-width: 240px" />
          <button class="adm-btn" :disabled="busy" @click="addAdmin">Add admin</button>
        </div>
      </section>

      <!-- ===== Old public links ===== -->
      <section class="section-group">
        <label class="section-label">Old public file links</label>
        <p class="muted" style="margin-top: 0">
          Files used to get public download links ("…?alt=media&amp;token=…") that worked for anyone who had them.
          Revoking turns those links off. The files themselves are kept, and admins can still open them here.
        </p>
        <div class="adm-row">
          <button class="adm-btn" :disabled="busy" @click="revoke(true)">Check (dry run)</button>
          <button class="adm-btn danger" :disabled="busy || !dryRun" @click="revoke(false)">Revoke all links</button>
        </div>
        <div v-if="dryRun" class="adm-msg" style="margin-top: 12px">
          {{ dryRun.dryRun ? "Dry run" : "Done" }}: {{ dryRun.totalFiles }} files, {{ dryRun.withToken }} with a public link<span
            v-if="!dryRun.dryRun"
            >, {{ dryRun.revoked }} revoked</span
          >.
          <span v-for="(n, f) in dryRun.byFolder" :key="f"> {{ f }}/: {{ n }}.</span>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db } from "../../../js/firebase.js";
import { OWNER_EMAIL, currentUser } from "../../../js/adminAuth.js";
import { loadBusinesses, saveBusiness, sortedBusinesses } from "../../../js/admin/businesses.js";
import { formatNumber, initCounter, loadCounters, scanExistingNumbers } from "../../../js/admin/docService.js";
import { DOC_TYPES } from "../../../js/admin/money.js";

const TYPES = ["INVOICE", "QUOTE", "RECEIPT", "CREDIT_NOTE"];

const businesses = ref({});
const counters = ref({});
const scan = ref({});
const draft = ref({}); // per sequence, before set-up: { prefix, pad, next }
const fmt = (c) => (c && Number(c.next) > 0 ? formatNumber(c.prefix, c.next, c.pad) : "—");
const admins = ref([]);
const newAdmin = ref("");
const editId = ref("ygp");
const edit = ref(null);
const dryRun = ref(null);
const busy = ref(false);
const error = ref("");
const notice = ref("");

const businessList = computed(() => sortedBusinesses(businesses.value));

async function run(fn, ok) {
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await fn();
    if (ok) notice.value = ok;
  } catch (e) {
    console.error(e);
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function load() {
  const uid = currentUser()?.uid;
  businesses.value = await loadBusinesses({ fresh: true, uid });
  counters.value = await loadCounters();
  const prefixes = {};
  for (const b of Object.values(businesses.value)) Object.assign(prefixes, Object.fromEntries(Object.values(b.prefixes || {}).map((p) => [p, p])));
  scan.value = await scanExistingNumbers(prefixes);
  for (const b of Object.values(businesses.value)) {
    for (const t of TYPES) {
      const key = `${b.id}_${t}`;
      if (!draft.value[key]) {
        const prefix = b.prefixes?.[t] ?? "";
        // Prefixed sequences continue from the highest existing number; others are entered by hand.
        draft.value[key] = { prefix, pad: b.numberPad?.[t] ?? 0, next: prefix ? scan.value[prefix]?.suggestedNext ?? 1000 : null };
      }
    }
  }
  const a = await getDocs(collection(db, "admins"));
  admins.value = a.docs.map((d) => ({ id: d.id, ...d.data() }));
  editBusiness(editId.value);
}

function editBusiness(id) {
  editId.value = id;
  edit.value = businesses.value[id] ? JSON.parse(JSON.stringify(businesses.value[id])) : null;
}

onMounted(() => run(load));

function setupCounter(b, t) {
  const key = `${b.id}_${t}`;
  const d = draft.value[key];
  const next = Number(d.next);
  if (!(next > 0) || !Number.isInteger(next)) return (error.value = "Enter a whole starting number.");
  if (d.prefix && !/^[A-Za-z0-9-]{1,12}$/.test(d.prefix)) return (error.value = "Prefix: letters, digits and dashes only.");
  const first = formatNumber(d.prefix, next, d.pad);
  if (!confirm(`Start ${DOC_TYPES[t]} numbers for ${b.name} at ${first}? This cannot be changed later.`)) return;
  run(async () => {
    await initCounter(b.id, t, d.prefix, next, d.pad);
    counters.value = await loadCounters();
  }, `${b.name} ${DOC_TYPES[t]} numbering set up. Next: ${first}.`);
}

function saveBiz() {
  const e = edit.value;
  run(async () => {
    const { prefixes, ...rest } = e; // prefixes are not editable here
    await saveBusiness(editId.value, rest, currentUser().uid);
    businesses.value = await loadBusinesses({ fresh: true });
  }, `${e.name} saved.`);
}

function addAdmin() {
  const email = newAdmin.value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return (error.value = "Enter a valid email.");
  run(async () => {
    await setDoc(doc(db, "admins", email), {
      addedAt: serverTimestamp(),
      addedAtISO: new Date().toISOString(),
      addedBy: currentUser().email,
      updatedBy: currentUser().uid,
    });
    newAdmin.value = "";
    await load();
  }, `${email} can now sign in.`);
}

function removeAdmin(email) {
  if (!confirm(`Remove admin access for ${email}?`)) return;
  run(async () => {
    await deleteDoc(doc(db, "admins", email));
    await load();
  }, `${email} removed.`);
}

function revoke(isDry) {
  if (!isDry && !confirm(`Turn off ${dryRun.value?.withToken ?? "all"} old public file links? This cannot be undone (the files are kept).`)) return;
  run(async () => {
    const fn = httpsCallable(getFunctions(app, "northamerica-northeast2"), "revokePublicLinks", { timeout: 300000 });
    const res = await fn({ dryRun: isDry });
    dryRun.value = res.data;
  });
}
</script>

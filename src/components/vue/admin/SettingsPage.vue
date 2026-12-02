<template>
  <div class="adm-page">
    <div class="adm-wrap">
      <h1>Settings</h1>
      <p class="adm-sub">Businesses, document numbering, admins and file links</p>
      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <!-- ===== Numbering ===== -->
      <div class="adm-card">
        <h2>Document numbering</h2>
        <p class="muted" style="margin-top: 0">
          Each sequence is set up once. After that numbers are assigned automatically when a document is saved, always +1,
          and can never be changed or reused.
        </p>
        <div v-for="b in businessList" :key="b.id" style="margin-bottom: 18px">
          <strong>{{ b.name }}</strong>
          <div class="adm-table-wrap">
            <table class="adm-table">
              <thead><tr><th>Type</th><th>Prefix</th><th>Existing records</th><th>Next number</th><th></th></tr></thead>
              <tbody>
                <tr v-for="t in TYPES" :key="t">
                  <td>{{ DOC_TYPES[t] }}</td>
                  <td>{{ counters[`${b.id}_${t}`]?.prefix || b.prefixes?.[t] }}</td>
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
                    <strong v-if="counters[`${b.id}_${t}`]">{{ counters[`${b.id}_${t}`].prefix }}-{{ counters[`${b.id}_${t}`].next }}</strong>
                    <input v-else type="number" v-model.number="startAt[`${b.id}_${t}`]" style="width: 110px" />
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
      </div>

      <!-- ===== Businesses ===== -->
      <div class="adm-card">
        <h2>Businesses</h2>
        <div class="adm-row" style="margin-bottom: 14px">
          <button v-for="b in businessList" :key="b.id" class="adm-btn" :class="{ primary: editId === b.id }" @click="editBusiness(b.id)">
            {{ b.name }}
          </button>
        </div>
        <div v-if="edit" class="adm-stack">
          <div class="adm-grid">
            <label class="adm-field">Display name<input v-model="edit.name" /></label>
            <label class="adm-field">Legal / registered name<input v-model="edit.legalName" /></label>
            <label class="adm-field">HST number<input v-model="edit.hstNumber" /></label>
            <label class="adm-field">Phone<input v-model="edit.phone" /></label>
            <label class="adm-field">Email shown on documents<input v-model="edit.email" /></label>
            <label class="adm-field">Customer replies go to<input v-model="edit.replyTo" /></label>
            <label class="adm-field">Website<input v-model="edit.website" /></label>
            <label class="adm-field">Address<input v-model="edit.address" /></label>
            <label class="adm-field">Logo (path on this site)<input v-model="edit.logoUrl" placeholder="/logo.png" /></label>
            <label class="adm-field">Accent colour<input v-model="edit.colorPrimary" placeholder="#f59e0b" /></label>
            <label class="adm-field">Header colour<input v-model="edit.colorDark" placeholder="#1e293b" /></label>
            <label class="adm-field">Default deposit %<input type="number" v-model.number="edit.defaultDepositPct" /></label>
            <label class="adm-field">Google review link<input v-model="edit.googleReviewUrl" placeholder="https://g.page/r/..." /></label>
            <label class="adm-field">HomeStars profile link<input v-model="edit.homestarsUrl" /></label>
          </div>
          <label class="adm-field">Default notes on new documents<textarea v-model="edit.defaultNotes" rows="2"></textarea></label>
          <label class="adm-row" style="font-size: 14px"><input type="checkbox" v-model="edit.active" /> Active</label>
          <p class="muted" style="font-size: 12px">
            Prefixes: {{ Object.values(edit.prefixes || {}).join(" / ") }}. They are fixed once numbering is set up.
          </p>
          <button class="adm-btn primary" :disabled="busy" @click="saveBiz">Save {{ edit.name }}</button>
        </div>
      </div>

      <!-- ===== Admins ===== -->
      <div class="adm-card">
        <h2>Admins</h2>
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
      </div>

      <!-- ===== Old public links ===== -->
      <div class="adm-card">
        <h2>Old public file links</h2>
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
      </div>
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
import { initCounter, loadCounters, scanExistingNumbers } from "../../../js/admin/docService.js";
import { DOC_TYPES } from "../../../js/admin/money.js";

const TYPES = ["INVOICE", "QUOTE", "RECEIPT", "CREDIT_NOTE"];

const businesses = ref({});
const counters = ref({});
const scan = ref({});
const startAt = ref({});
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
      if (startAt.value[key] === undefined) startAt.value[key] = scan.value[b.prefixes?.[t]]?.suggestedNext ?? 1000;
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
  const prefix = b.prefixes?.[t];
  const next = Number(startAt.value[key]);
  if (!prefix || !(next > 0)) return (error.value = "Enter a starting number.");
  if (!confirm(`Start ${DOC_TYPES[t]} numbers for ${b.name} at ${prefix}-${next}? This cannot be changed later.`)) return;
  run(async () => {
    await initCounter(b.id, t, prefix, next);
    counters.value = await loadCounters();
  }, `${prefix} numbering set up. Next: ${prefix}-${next}.`);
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

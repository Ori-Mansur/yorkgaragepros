<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <p><a :href="link('customers/')" class="muted">← {{ business.name }} customers</a></p>
      <header class="header">
        <div class="brand">
          <h2>Build customers from documents</h2>
          <span class="sub-brand">Dry run first: nothing is written until you click Apply. Documents are never changed.</span>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>
      <p v-if="!(access.owner || access.all)" class="adm-msg">Only the owner (or an admin with every business) can run this.</p>
      <p v-else-if="loading" class="muted">Reading {{ business.name }} documents…</p>

      <template v-if="plan">
        <section class="section-group">
          <label class="section-label">Report</label>
          <p class="muted" style="margin-top: 0">
            {{ plan.proposed.length }} proposed customer(s) from {{ docCount }} document(s).
            Documents with the same name and the same phone, email or address are grouped as one customer.
            {{ plan.skipped }} document(s) already linked to a customer were skipped.
            {{ plan.existingCount }} existing customer record(s) were checked for matches.
          </p>
        </section>

        <section class="section-group" v-if="plan.suggestions.length">
          <label class="section-label">Possible matches: tick the ones that are the same person ({{ approvedCount }} approved)</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead><tr><th>Same person?</th><th>Proposed customer</th><th>Matches</th><th>Shared</th></tr></thead>
              <tbody>
                <tr v-for="s in plan.suggestions" :key="s.id">
                  <td data-label="Same person?"><input type="checkbox" v-model="s.approved" /></td>
                  <td data-label="Proposed customer">{{ byPid[s.a].contact.clientName }} <span class="muted" style="font-size: 11px">{{ byPid[s.a].contact.phone }} {{ byPid[s.a].contact.email }}</span></td>
                  <td data-label="Matches">
                    <template v-if="s.kind === 'existing'">existing customer <strong>{{ s.bName }}</strong></template>
                    <template v-else>{{ byPid[s.b].contact.clientName }} <span class="muted" style="font-size: 11px">{{ byPid[s.b].contact.phone }} {{ byPid[s.b].contact.email }}</span></template>
                  </td>
                  <td data-label="Shared">{{ s.reasons.join(", ") }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="section-group">
          <label class="section-label">Proposed customers</label>
          <div class="adm-table-wrap">
            <table class="adm-table cards">
              <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Address</th><th>Documents</th><th>Last purchase</th></tr></thead>
              <tbody>
                <tr v-for="p in plan.proposed" :key="p.pid">
                  <td data-label="Name"><strong>{{ p.contact.clientName }}</strong></td>
                  <td data-label="Phone">{{ p.contact.phone }}</td>
                  <td data-label="Email">{{ p.contact.email }}</td>
                  <td data-label="Address">{{ p.contact.address }}</td>
                  <td data-label="Documents">{{ p.docs.map((d) => d.number).join(", ") }}</td>
                  <td data-label="Last purchase">{{ p.lastPurchaseDate || "—" }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="section-group">
          <button class="generate-btn" :disabled="busy || !plan.proposed.length" @click="apply">
            APPLY: CREATE {{ finalCount }} CUSTOMER(S)<template v-if="linkCount"> AND LINK {{ linkCount }} TO EXISTING</template>
          </button>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref } from "vue";
import { applyImport, buildImportProposal } from "../../../js/admin/customers.js";

const { business, link, access } = inject("admin");
const plan = ref(null);
const loading = ref(true);
const busy = ref(false);
const error = ref("");
const notice = ref("");

const byPid = computed(() => Object.fromEntries((plan.value?.proposed || []).map((p) => [p.pid, p])));
const docCount = computed(() => (plan.value?.proposed || []).reduce((n, p) => n + p.docs.length, 0));
const approvedCount = computed(() => (plan.value?.suggestions || []).filter((s) => s.approved).length);

// Same grouping as applyImport, to show what Apply will do.
const outcome = computed(() => {
  if (!plan.value) return { created: 0, linked: 0 };
  const parent = Object.fromEntries(plan.value.proposed.map((p) => [p.pid, p.pid]));
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const s of plan.value.suggestions) if (s.approved && s.kind === "proposed") parent[find(s.a)] = find(s.b);
  const roots = new Set(plan.value.proposed.map((p) => find(p.pid)));
  const toExisting = new Set(plan.value.suggestions.filter((s) => s.approved && s.kind === "existing").map((s) => find(s.a)));
  return { created: [...roots].filter((r) => !toExisting.has(r)).length, linked: [...roots].filter((r) => toExisting.has(r)).length };
});
const finalCount = computed(() => outcome.value.created);
const linkCount = computed(() => outcome.value.linked);

onMounted(async () => {
  if (!(access.value.owner || access.value.all)) return (loading.value = false);
  try {
    plan.value = await buildImportProposal(business.value);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

async function apply() {
  if (!confirm(`Create ${finalCount.value} customer(s)${linkCount.value ? ` and link ${linkCount.value} to existing customers` : ""} for ${business.value.name}? Documents are not changed.`)) return;
  busy.value = true;
  error.value = "";
  try {
    const r = await applyImport(plan.value);
    notice.value = `Done: ${r.created} customer(s) created, ${r.linkedExisting} linked to existing customers. Logged in migrations.`;
    plan.value = await buildImportProposal(business.value);
  } catch (e) {
    console.error(e);
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

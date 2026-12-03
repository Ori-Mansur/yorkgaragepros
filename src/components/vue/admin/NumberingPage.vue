<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <header class="header">
        <div class="brand">
          <h2>Numbering</h2>
          <span class="sub-brand">{{ business.name }} document numbers</span>
        </div>
      </header>

      <p v-if="error" class="adm-msg bad">{{ error }}</p>
      <p v-if="notice" class="adm-msg good">{{ notice }}</p>

      <section class="section-group">
        <p class="muted" style="margin-top: 0">
          Each sequence is set up once. After that numbers are assigned automatically when a document is saved, always +1, and can
          never be changed or reused. Prefix can be blank; padding adds leading zeros (7 gives 0000046). The format starts from this
          business's numbering defaults in Settings. If you are continuing numbers from another system, enter the next number after
          the highest one there.
        </p>
        <div class="adm-table-wrap">
          <table class="adm-table cards">
            <thead>
              <tr><th>Type</th><th>Prefix</th><th>Padding</th><th>Next number</th><th>Looks like</th><th>Existing records</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="t in DOC_TYPE_KEYS" :key="t">
                <td><strong>{{ DOC_TYPES[t] }}</strong></td>
                <template v-if="counters[key(t)]">
                  <td data-label="Prefix">{{ counters[key(t)].prefix || "(none)" }}</td>
                  <td data-label="Padding">{{ counters[key(t)].pad || "—" }}</td>
                  <td data-label="Next number" colspan="2"><strong>{{ fmt(counters[key(t)]) }}</strong></td>
                </template>
                <template v-else>
                  <td data-label="Prefix"><input v-model.trim="draft[t].prefix" placeholder="(none)" style="width: 90px" /></td>
                  <td data-label="Padding"><input type="number" min="0" max="10" v-model.number="draft[t].pad" style="width: 70px" /></td>
                  <td data-label="Next number"><input type="number" min="1" v-model.number="draft[t].next" style="width: 110px" placeholder="enter" /></td>
                  <td data-label="Looks like" class="muted">{{ fmt(draft[t]) }}</td>
                </template>
                <td data-label="Existing records">
                  <template v-if="scan[draft[t]?.prefix]?.count">
                    {{ scan[draft[t].prefix].count }} found, highest {{ draft[t].prefix }}-{{ scan[draft[t].prefix].highest }}
                    <div v-if="scan[draft[t].prefix].outliers.length" class="adm-msg bad" style="margin: 6px 0 0; font-size: 12px">
                      Unusual numbers {{ scan[draft[t].prefix].outliers.map((n) => `${draft[t].prefix}-${n}`).join(", ") }} look like the old
                      random fallback, so they are ignored. The data cleanup phase will review them.
                    </div>
                  </template>
                  <span v-else class="muted">—</span>
                </td>
                <td>
                  <span v-if="counters[key(t)]" class="badge paid">set up</span>
                  <button v-else class="adm-btn small primary" :disabled="busy" @click="setup(t)">Set up</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onMounted, ref } from "vue";
import { counterId, formatNumber, initCounter, loadCounters, scanExistingNumbers } from "../../../js/admin/docService.js";
import { DOC_TYPE_KEYS } from "../../../js/admin/businesses.js";
import { DOC_TYPES } from "../../../js/admin/money.js";

// Current business (from the URL, resolved by AdminGate).
const { business } = inject("admin");
const bizId = computed(() => business.value.id);

const counters = ref({});
const scan = ref({});
// Start with the business's numbering defaults right away (the page reads
// draft[type] while the counters are still loading).
const draft = ref(
  Object.fromEntries(
    DOC_TYPE_KEYS.map((t) => [t, { prefix: business.value.prefixes?.[t] ?? "", pad: business.value.numberPad?.[t] ?? 0, next: null, fromDefaults: true }])
  )
);
const busy = ref(false);
const error = ref("");
const notice = ref("");

const key = (t) => counterId(bizId.value, t);
const fmt = (c) => (c && Number(c.next) > 0 ? formatNumber(c.prefix, c.next, c.pad) : "—");

async function load() {
  try {
    counters.value = await loadCounters(bizId.value);
    const b = business.value;
    // Old (pre-phase-2) records only count for the business that owns them.
    scan.value = b.ownsLegacyRecords ? await scanExistingNumbers(Object.fromEntries(Object.values(b.prefixes || {}).filter(Boolean).map((p) => [p, p]))) : {};
    for (const t of DOC_TYPE_KEYS) {
      if (draft.value[t] && !draft.value[t].fromDefaults) continue;
      const prefix = b.prefixes?.[t] ?? "";
      // Prefixed sequences of the old-records business continue from the highest
      // existing number; everything else is entered by hand.
      draft.value[t] = { prefix, pad: b.numberPad?.[t] ?? 0, next: prefix && scan.value[prefix]?.suggestedNext ? scan.value[prefix].suggestedNext : null };
    }
  } catch (e) {
    error.value = e.message;
  }
}
onMounted(load);

async function setup(t) {
  const d = draft.value[t];
  const next = Number(d.next);
  error.value = "";
  if (!(next > 0) || !Number.isInteger(next)) return (error.value = "Enter a whole starting number.");
  if (d.prefix && !/^[A-Za-z0-9-]{1,12}$/.test(d.prefix)) return (error.value = "Prefix: letters, digits and dashes only.");
  const first = formatNumber(d.prefix, next, d.pad);
  if (!confirm(`Start ${DOC_TYPES[t]} numbers for ${business.value.name} at ${first}? This cannot be changed later.`)) return;
  busy.value = true;
  try {
    await initCounter(bizId.value, t, d.prefix, next, d.pad);
    await load();
    notice.value = `${business.value.name} ${DOC_TYPES[t]} numbering set up. Next: ${first}.`;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

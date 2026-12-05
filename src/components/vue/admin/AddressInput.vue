<template>
  <!-- One address box for every admin screen: type freely, or pick a Google
       suggestion (Canada, biased to Ontario). Picking fills the address line;
       the "pick" event gives the separate parts (postal code, city, ...). -->
  <div style="position: relative; width: 100%">
    <input
      :value="modelValue"
      :placeholder="placeholder"
      autocomplete="off"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="open && hits.length > 0"
      @focus="warm"
      @input="onInput"
      @keydown="onKey"
      @blur="onBlur"
    />
    <div
      v-if="open && hits.length"
      role="listbox"
      style="position: absolute; left: 0; right: 0; top: 100%; margin-top: 4px; z-index: 60; background: #0f172a; border: 1px solid #334155; border-radius: 8px; overflow: hidden; box-shadow: 0 8px 24px rgba(2, 6, 23, 0.5)"
    >
      <button
        v-for="(h, i) in hits"
        :key="i"
        type="button"
        role="option"
        :aria-selected="i === active"
        style="display: block; width: 100%; text-align: left; padding: 10px 12px; border: 0; border-bottom: 1px solid #1e293b; color: #f8fafc; font: inherit; font-size: 14px; cursor: pointer"
        :style="{ background: i === active ? '#1e293b' : 'transparent' }"
        @mousedown.prevent="pick(h)"
        @mouseenter="active = i"
      >
        <strong>{{ h.main }}</strong> <span class="muted" style="font-size: 12px">{{ h.secondary }}</span>
      </button>
      <div class="muted" style="font-size: 10px; padding: 4px 12px; text-align: right">Suggestions by Google</div>
    </div>
    <p v-if="note" class="muted" style="font-size: 11px; margin: 4px 0 0">{{ note }}</p>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { COUNTRY_CODES, ONTARIO_BOUNDS, parsePlace } from "../../../js/admin/addressParse.js";
import { loadPlaces } from "../../../js/admin/googleMaps.js";

const props = defineProps({
  modelValue: { type: String, default: "" },
  placeholder: { type: String, default: "Start typing an address" },
  // Warn when the picked address has no full postal code (customer link unlock).
  needPostal: { type: Boolean, default: false },
});
// pick: parsed place ({ address, street, city, province, postalCode, lat, lng, ... }),
// or null as soon as the text is edited by hand.
const emit = defineEmits(["update:modelValue", "pick"]);

const hits = ref([]);
const open = ref(false);
const active = ref(-1);
const note = ref("");
let places = null;
let token = null;
let timer = null;
let seq = 0;

async function warm() {
  if (places) return;
  try {
    places = await loadPlaces();
  } catch (e) {
    note.value = "Address lookup unavailable right now: type the address.";
    console.warn("Places failed to load:", e?.message || e);
  }
}

function onInput(ev) {
  const text = ev.target.value;
  emit("update:modelValue", text);
  emit("pick", null);
  if (note.value && !note.value.startsWith("Address lookup")) note.value = "";
  clearTimeout(timer);
  if (text.trim().length < 3) {
    hits.value = [];
    return;
  }
  timer = setTimeout(() => suggest(text), 250);
}

async function suggest(text) {
  await warm();
  if (!places?.AutocompleteSuggestion) return;
  const mine = ++seq;
  try {
    // One session per address: the typing is billed once with the final details.
    token ||= new places.AutocompleteSessionToken();
    const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input: text,
      sessionToken: token,
      includedRegionCodes: COUNTRY_CODES,
      locationBias: ONTARIO_BOUNDS,
      language: "en",
      region: "ca",
    });
    if (mine !== seq) return; // a newer keystroke won
    hits.value = (suggestions || [])
      .map((s) => s.placePrediction)
      .filter(Boolean)
      .slice(0, 5)
      .map((p) => ({ p, main: p.mainText?.toString() || p.text?.toString() || "", secondary: p.secondaryText?.toString() || "" }));
    active.value = -1;
    open.value = true;
  } catch (e) {
    console.warn("Address suggestions failed:", e?.message || e);
    hits.value = [];
  }
}

async function pick(h) {
  open.value = false;
  hits.value = [];
  try {
    const place = h.p.toPlace();
    await place.fetchFields({ fields: ["formattedAddress", "addressComponents", "location"] });
    const parsed = parsePlace(place);
    emit("update:modelValue", parsed.address);
    emit("pick", parsed);
    note.value = props.needPostal && !parsed.postalCode ? "Google has no full postal code for this address: add it at the end." : "";
  } catch (e) {
    // Keep what Google showed; the person can fix it by hand.
    emit("update:modelValue", [h.main, h.secondary].filter(Boolean).join(", "));
    console.warn("Address details failed:", e?.message || e);
  } finally {
    token = null; // next address starts a new session
  }
}

function onKey(ev) {
  if (!open.value || !hits.value.length) return;
  if (ev.key === "ArrowDown") {
    ev.preventDefault();
    active.value = (active.value + 1) % hits.value.length;
  } else if (ev.key === "ArrowUp") {
    ev.preventDefault();
    active.value = (active.value - 1 + hits.value.length) % hits.value.length;
  } else if (ev.key === "Enter" && active.value >= 0) {
    ev.preventDefault();
    pick(hits.value[active.value]);
  } else if (ev.key === "Escape") {
    open.value = false;
  }
}

function onBlur() {
  setTimeout(() => (open.value = false), 150);
}
</script>

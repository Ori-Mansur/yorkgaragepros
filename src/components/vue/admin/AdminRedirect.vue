<template>
  <div class="invoice-container">
    <div class="invoice-generator wide">
      <p v-if="message" class="adm-msg" :class="{ bad: failed }">{{ message }}</p>
      <p v-else class="muted">Opening…</p>
      <p v-if="failed && options.length" class="muted">
        Open: <a v-for="b in options" :key="b.id" :href="`/admin/${slugOf(b)}/documents/`" style="margin-right: 10px; color: #f59e0b">{{ b.name }}</a>
      </p>
    </div>
  </div>
</template>

<script setup>
// /admin and the old (pre business-route) admin URLs: work out the business
// and send the browser to /admin/{slug}/... . Old links keep working.
//   target "home"        -> last business used (or the first one allowed)
//   target "documents" / "new" / "presets" / "pricing"
//                        -> same page in ?biz= business, else last used
//   target "document"    -> the business the document belongs to
import { computed, inject, onMounted, ref } from "vue";
import { getDoc, doc } from "firebase/firestore";
import { db } from "../../../js/firebase.js";
import { canBiz } from "../../../js/adminAuth.js";
import { lastBusiness, slugOf, sortedBusinesses } from "../../../js/admin/businesses.js";

const props = defineProps({ target: { type: String, default: "home" }, id: { type: String, default: "" } });
const { businesses } = inject("admin");
const message = ref("");
const failed = ref(false);
const options = computed(() => sortedBusinesses(businesses.value).filter((b) => b.active !== false && canBiz(b.id)));

const PATHS = { home: "documents/", documents: "documents/", new: "documents/new/", presets: "presets/", pricing: "pricing/" };

function pick() {
  const map = businesses.value;
  const fromQuery = new URLSearchParams(window.location.search).get("biz");
  const bySlugOrId = (s) => Object.values(map).find((b) => (slugOf(b) === s || b.id === s) && canBiz(b.id));
  return (fromQuery && bySlugOrId(fromQuery)) || bySlugOrId(lastBusiness()) || options.value[0] || null;
}

onMounted(async () => {
  try {
    let b = null;
    if (props.target === "document" && props.id) {
      const snap = await getDoc(doc(db, "documents", props.id));
      const owner = Object.values(businesses.value).find((x) => x.ownsLegacyRecords);
      const bizId = snap.exists() ? snap.data().bizId || owner?.id : null;
      b = bizId ? businesses.value[bizId] : null;
      if (b) return window.location.replace(`/admin/${slugOf(b)}/documents/${props.id}/`);
    }
    b = b || pick();
    if (!b) {
      failed.value = true;
      message.value = "You do not have access to any business yet. Ask the owner to give you access.";
      return;
    }
    const keep = new URLSearchParams(window.location.search);
    keep.delete("biz");
    const qs = keep.toString();
    window.location.replace(`/admin/${slugOf(b)}/${PATHS[props.target] || PATHS.home}${qs ? `?${qs}` : ""}`);
  } catch (e) {
    failed.value = true;
    message.value = e.message;
  }
});
</script>

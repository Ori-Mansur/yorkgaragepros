<template>
  <AdminGate>
    <DocumentDetail :id="id" />
  </AdminGate>
</template>

<script setup>
// Page wrapper: the screen is only created after an admin has signed in.
import AdminGate from "./AdminGate.vue";
import DocumentDetail from "./DocumentDetail.vue";

defineProps({ id: { type: String, required: true } });
</script>

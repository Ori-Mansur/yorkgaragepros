<template>
  <AdminGate>
    <PresetsPage />
  </AdminGate>
</template>

<script setup>
// Page wrapper: the screen is only created after an admin has signed in.
import AdminGate from "./AdminGate.vue";
import PresetsPage from "./PresetsPage.vue";
</script>

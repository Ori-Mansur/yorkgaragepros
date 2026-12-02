<template>
  <AdminGate>
    <SettingsPage />
  </AdminGate>
</template>

<script setup>
// Page wrapper: the screen is only created after an admin has signed in.
import AdminGate from "./AdminGate.vue";
import SettingsPage from "./SettingsPage.vue";
</script>

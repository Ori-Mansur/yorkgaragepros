<template>
  <AdminGate>
    <DocumentsList />
  </AdminGate>
</template>

<script setup>
// Page wrapper: the screen is only created after an admin has signed in.
import AdminGate from "./AdminGate.vue";
import DocumentsList from "./DocumentsList.vue";
</script>

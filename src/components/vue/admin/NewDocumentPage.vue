<template>
  <AdminGate>
    <InvoiceCreator />
  </AdminGate>
</template>

<script setup>
// Page wrapper: the screen is only created after an admin has signed in.
import AdminGate from "./AdminGate.vue";
import InvoiceCreator from "./../InvoiceCreator.vue";
</script>

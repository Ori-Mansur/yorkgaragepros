<template>
  <AdminGate>
    <PricingPage />
  </AdminGate>
</template>

<script setup>
// Page wrapper: the screen is only created after an admin has signed in.
import AdminGate from "./AdminGate.vue";
import PricingPage from "./PricingPage.vue";
</script>

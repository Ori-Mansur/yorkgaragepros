<template>
  <AdminGate :biz="biz" :owner-only="ownerOnly" :global-title="globalTitle">
    <component :is="view" v-bind="viewProps" />
  </AdminGate>
</template>

<script setup>
// The one entry point for every admin page. Astro pages under src/pages/admin/
// only pick the screen and pass the URL parameters; the same screens serve
// every business (the business comes from the URL slug, via AdminGate).
import { computed, defineAsyncComponent } from "vue";
import AdminGate from "./AdminGate.vue";

const props = defineProps({
  screen: { type: String, required: true },
  biz: { type: String, default: "" },
  id: { type: String, default: "" },
  redirect: { type: String, default: "" },
});

const SCREENS = {
  documents: () => import("./DocumentsList.vue"),
  new: () => import("../InvoiceCreator.vue"),
  document: () => import("./DocumentDetail.vue"),
  presets: () => import("./PresetsPage.vue"),
  pricing: () => import("./PricingPage.vue"),
  numbering: () => import("./NumberingPage.vue"),
  customers: () => import("./CustomersList.vue"),
  customer: () => import("./CustomerDetail.vue"),
  customerImport: () => import("./CustomerImport.vue"),
  leadReport: () => import("./LeadReport.vue"),
  expenses: () => import("./ExpensesPage.vue"),
  mileage: () => import("./MileagePage.vue"),
  subcontractors: () => import("./SubcontractorsPage.vue"),
  partners: () => import("./PartnersPage.vue"),
  vendors: () => import("./VendorsPage.vue"),
  vendor: () => import("./VendorDetail.vue"),
  recurring: () => import("./RecurringPage.vue"),
  warranty: () => import("./WarrantyPage.vue"),
  export: () => import("./ExportPage.vue"),
  settings: () => import("./SettingsPage.vue"),
  overview: () => import("./OverviewPage.vue"),
  home: () => import("./AdminRedirect.vue"),
  redirect: () => import("./AdminRedirect.vue"),
};
const OWNER_ONLY = ["settings", "overview", "export"];
const TITLES = { settings: "Settings", overview: "Overview", export: "Accountant export", home: "Admin", redirect: "Admin" };

const view = defineAsyncComponent(SCREENS[props.screen] || SCREENS.home);
const ownerOnly = OWNER_ONLY.includes(props.screen);
const globalTitle = TITLES[props.screen] || "Admin";
const viewProps = computed(() => {
  if (props.screen === "document" || props.screen === "customer" || props.screen === "vendor") return { id: props.id };
  if (props.screen === "home" || props.screen === "redirect") return { target: props.redirect || "home", id: props.id };
  return {};
});
</script>

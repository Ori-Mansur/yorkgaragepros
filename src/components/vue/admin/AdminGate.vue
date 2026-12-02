<template>
  <div class="admin-gate">
    <div v-if="state === 'loading'" class="gate-card">
      <p class="muted">Checking sign-in…</p>
    </div>

    <div v-else-if="state === 'signedOut'" class="gate-card">
      <h2>York Garage Pros</h2>
      <p class="muted">Admin sign-in</p>
      <button class="gate-btn" @click="signIn">Sign in with Google</button>
      <p v-if="error" class="gate-error">{{ error }}</p>
    </div>

    <div v-else-if="state === 'notAdmin'" class="gate-card">
      <h2>No access</h2>
      <p class="muted">{{ user?.email }} is not an admin.</p>
      <button class="gate-btn" @click="signOut">Sign out</button>
    </div>

    <template v-else>
      <nav class="admin-bar">
        <span class="admin-brand">YGP Admin</span>
        <a href="/admin/dashboard/">Documents</a>
        <a href="/admin/documents/new/">+ New</a>
        <a href="/admin/settings/">Settings</a>
        <span class="spacer"></span>
        <span class="admin-user">{{ user?.email }}</span>
        <button class="link-btn" @click="signOut">Sign out</button>
      </nav>
      <slot />
    </template>
  </div>
</template>

<script setup>
// Wrap every admin screen in this component. The slot (the screen itself) is
// only created after an admin has signed in, so screens never query Firestore
// while signed out.
import { useAdminAuth } from "../../../js/adminAuth.js";

const { state, user, error, signIn, signOut } = useAdminAuth();
</script>

<style scoped>
.gate-card {
  max-width: 360px;
  margin: 15vh auto;
  padding: 32px;
  text-align: center;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  box-shadow: 0 4px 20px rgba(15, 23, 42, 0.06);
}
.gate-card h2 {
  margin: 0 0 4px;
  color: #1e293b;
}
.muted {
  color: #64748b;
  margin: 0 0 20px;
}
.gate-btn {
  width: 100%;
  padding: 12px;
  border: 0;
  border-radius: 8px;
  background: #1e293b;
  color: #f59e0b;
  font-weight: 700;
  cursor: pointer;
}
.gate-error {
  color: #b91c1c;
  font-size: 0.85rem;
  margin-top: 12px;
}
.admin-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 10px 16px;
  background: #1e293b;
  color: #e2e8f0;
  font-size: 0.9rem;
  flex-wrap: wrap;
}
.admin-bar a {
  color: #e2e8f0;
  text-decoration: none;
}
.admin-bar a:hover {
  color: #f59e0b;
}
.admin-brand {
  font-weight: 800;
  color: #f59e0b;
}
.spacer {
  flex: 1;
}
.admin-user {
  color: #94a3b8;
}
.link-btn {
  background: none;
  border: 0;
  color: #e2e8f0;
  cursor: pointer;
  text-decoration: underline;
}
</style>

<style src="./admin.css"></style>

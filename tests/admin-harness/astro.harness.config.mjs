// Local admin test harness (never used for builds or deploys):
//   npx astro dev --config tests/admin-harness/astro.harness.config.mjs --port 4398
// Same site config, but the Firebase SDK is swapped for an in-memory fake with
// sample data (signed-in owner), so admin screens can be checked at phone width.
import baseConfig from "../../astro.config.mjs";
import { fileURLToPath } from "node:url";

const mock = fileURLToPath(new URL("./firebase-mock.js", import.meta.url));

export default {
  ...baseConfig,
  vite: {
    ...baseConfig.vite,
    resolve: {
      alias: ["app", "auth", "firestore", "storage", "functions"].map((m) => ({ find: new RegExp(`^firebase/${m}$`), replacement: mock })),
    },
    optimizeDeps: { exclude: ["firebase"] },
    // Customer page /d/{token} talks to tests/admin-harness/doclink-server.mjs.
    define: { ...(baseConfig.vite?.define || {}), "import.meta.env.PUBLIC_DOCLINK_API": JSON.stringify(process.env.DOCLINK_API || "http://localhost:4397") },
  },
};

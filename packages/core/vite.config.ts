import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** Bundles the engine and UI into the one file a website includes with a script tag. */
export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL(".", import.meta.url)),
  logLevel: "warn",
  build: {
    emptyOutDir: false, // tsc writes to dist too.
    target: "es2022",
    lib: mode === "cloud"
      ? { entry: "src/cloud.ts", formats: ["es"], fileName: () => "webdive-cloud.js" } // Loaded only by sites that use a speech service.
      : { entry: "src/auto.ts", name: "WebDive", formats: ["iife"], fileName: () => "webdive.js" },
  },
}));

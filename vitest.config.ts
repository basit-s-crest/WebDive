import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (name: string) => fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: { alias: { "@webdive/manifest/safety": fileURLToPath(new URL("./packages/manifest/src/safety.ts", import.meta.url)), "@webdive/manifest": src("manifest"), "@webdive/scanner": src("scanner"), "@webdive/server": src("server") } },
  test: { include: ["test/**/*.test.ts"], testTimeout: 60_000, expect: { poll: { timeout: 10_000 } }, // A busy or battery-powered computer needs longer.
    hookTimeout: 60_000 /* Playwright gives Chrome 30 s to close. */, maxWorkers: "50%" /* Most workers also run a browser. */ },
});

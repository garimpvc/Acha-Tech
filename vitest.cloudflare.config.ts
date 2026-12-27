import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [cloudflareTest({
    remoteBindings: false,
    wrangler: { configPath: "./workers/mercadolivre-preview/wrangler.toml" },
  })],
  test: { include: ["tests/mercadolivre-oauth-state.integration.test.ts"] },
});

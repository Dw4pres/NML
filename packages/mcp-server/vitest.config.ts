import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const stub = fileURLToPath(
  new URL("./tests/cloudflare-workers-stub.ts", import.meta.url)
);

export default defineConfig({
  resolve: {
    conditions: ["source", "bun", "import", "module", "default"],
    alias: {
      "cloudflare:workers": stub,
      "cloudflare:email": stub,
    },
  },
  test: {
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    server: { deps: { inline: ["agents", /@modelcontextprotocol/, /eventsource/] } },
  },
});

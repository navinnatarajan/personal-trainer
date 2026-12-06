import { defineConfig } from "vitest/config";

export default defineConfig({
  // Mirrors the tsconfig path alias so component files — which import with "@/..." the
  // way Next resolves them — can be rendered in tests at all.
  resolve: {
    alias: { "@": new URL(".", import.meta.url).pathname.replace(/\/$/, "") },
  },
  test: {
    // Only the integration tests. These read .env.local and query the live project.
    include: ["**/*.integration.test.ts", "**/*.integration.test.tsx"],
    exclude: ["**/node_modules/**"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

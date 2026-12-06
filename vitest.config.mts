import { defineConfig } from "vitest/config";

export default defineConfig({
  // Mirrors the tsconfig path alias so component files — which import with "@/..." the
  // way Next resolves them — can be rendered in tests at all.
  resolve: {
    alias: { "@": new URL(".", import.meta.url).pathname.replace(/\/$/, "") },
  },
  test: {
    // Integration tests hit the live Supabase project, so they are excluded here:
    // `npm test` must stay fast and work with no network and no secrets.
    // Run them deliberately with `npm run test:integration`.
    exclude: [
      "**/node_modules/**",
      "**/*.integration.test.ts",
      "**/*.integration.test.tsx",
    ],
  },
});

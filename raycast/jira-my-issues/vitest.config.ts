import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Only the pure modules are tested. They never import `@raycast/api`, so the
    // suite runs in plain Node without the Raycast runtime.
    include: ["src/lib/**/*.test.ts"],
  },
});

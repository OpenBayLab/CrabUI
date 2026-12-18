import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    conditions: ["crabui-src"],
  },
  test: {
    environment: "node",
    include: ["packages/**/*.test.ts"],
    testTimeout: 20000,
  },
});

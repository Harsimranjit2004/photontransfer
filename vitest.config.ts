import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/fuzz/**/*.test.ts"],
    testTimeout: 120_000,
    pool: "forks",
  },
});

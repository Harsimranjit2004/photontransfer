import { describe, it } from "vitest";
import { runFuzz, targets } from "./targets.ts";

/** Short deterministic fuzz pass for CI. `npm run fuzz` runs the long version. */
describe("fuzz smoke", () => {
  for (const name of Object.keys(targets)) {
    it(name, async () => {
      await runFuzz(name, name === "receiverSession" ? 400 : 20_000, 20261210);
    });
  }
});

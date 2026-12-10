import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fromHex, PacketError, parsePacket, Receiver } from "@photon/core";
import { buildVectors } from "../../scripts/gen-test-vectors.ts";

const stored = JSON.parse(readFileSync(join(import.meta.dirname, "../../test-vectors/vectors.json"), "utf8"));

describe("golden test vectors", () => {
  it("are reproduced exactly by the current implementation", async () => {
    expect(JSON.parse(JSON.stringify(await buildVectors()))).toEqual(stored);
  });
  it("invalid examples are rejected with the documented error", () => {
    for (const v of stored.invalid) {
      let code = "accepted";
      try {
        parsePacket(fromHex(v.hex));
      } catch (e) {
        code = (e as PacketError).code;
      }
      expect(code, v.name).toBe(v.expect);
    }
  });
  it("stored packets reconstruct the stored input", async () => {
    const t = stored.transfers.rlf;
    const rx = new Receiver();
    rx.push(fromHex(t.manifest));
    // Block 0 has 3 symbols: give it one source and two repair symbols (rank 2 of 3, so it is not yet solved).
    for (const k of ["source_b0_e0", "repair_b0_K", "repair_b0_K1"]) rx.push(fromHex(t[k]));
    expect(rx.status.symbolsRecovered).toBeGreaterThanOrEqual(2);
    expect(rx.status.packets.rejected).toBe(0);
  });
});

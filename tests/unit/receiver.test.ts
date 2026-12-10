import { describe, expect, it } from "vitest";
import { bytesEqual, createSender, encodeDataPacket, encodeManifest, encodeMeta, IntegrityError, parsePacket, Receiver } from "@photon/core";
import { BASE, bytes, transfer } from "./helpers.ts";

describe("session handling", () => {
  it("ignores an overlapping second session and reports it", async () => {
    const fa = bytes(8000, 1);
    const fb = bytes(8000, 2);
    const a = await createSender(fa, { ...BASE, sessionId: 0xaaaa });
    const b = await createSender(fb, { ...BASE, sessionId: 0xbbbb });
    const rx = new Receiver();
    for (let n = 0; !rx.assembled; n++) {
      rx.push(a.frame(n).bytes);
      rx.push(b.frame(n).bytes);
    }
    const out = await rx.finalize();
    expect(bytesEqual(out.bytes, fa)).toBe(true);
    expect(rx.status.otherSessions).toBe(1);
    expect(rx.status.packets.foreign).toBeGreaterThan(0);
  });
  it("can be pinned to one session", async () => {
    const a = await createSender(bytes(2000, 1), { ...BASE, sessionId: 1 });
    const b = await createSender(bytes(2000, 2), { ...BASE, sessionId: 2 });
    const rx = new Receiver({ sessionId: 2 });
    expect(rx.push(a.frame(0).bytes).status).toBe("foreign");
    expect(rx.push(b.frame(0).bytes).status).toBe("manifest");
  });
  it("rejects a conflicting manifest that reuses the session id (collision)", async () => {
    const a = await createSender(bytes(2000, 1), { ...BASE, sessionId: 7 });
    const b = await createSender(bytes(2000, 2), { ...BASE, sessionId: 7 });
    const rx = new Receiver();
    rx.push(a.manifestPacket);
    expect(rx.push(a.manifestPacket).status).toBe("manifest-repeat");
    expect(rx.push(b.manifestPacket)).toMatchObject({ status: "rejected", reason: "conflict" });
  });
  it("bounds how much it buffers before a manifest and how many sessions it tracks", async () => {
    const rx = new Receiver({ limits: { maxPendingPackets: 10, maxSessions: 2 } });
    for (let i = 0; i < 10; i++) expect(rx.push(encodeDataPacket(1, 0, i, bytes(50))).status).toBe("buffered");
    expect(rx.push(encodeDataPacket(1, 0, 11, bytes(50)))).toMatchObject({ status: "rejected", reason: "overflow" });
    expect(rx.push(encodeDataPacket(2, 0, 0, bytes(50))).status).toBe("buffered");
    expect(rx.push(encodeDataPacket(3, 0, 0, bytes(50))).status).toBe("foreign");
    const rx2 = new Receiver({ limits: { maxPendingBytes: 100 } });
    expect(rx2.push(encodeDataPacket(1, 0, 0, bytes(60))).status).toBe("buffered");
    expect(rx2.push(encodeDataPacket(1, 0, 1, bytes(60)))).toMatchObject({ reason: "overflow" });
  });
});

describe("validation of untrusted input", () => {
  it("rejects data that does not fit the session", async () => {
    const s = await createSender(bytes(1000), { ...BASE, transport: "seq" });
    const rx = new Receiver();
    rx.push(s.manifestPacket);
    expect(rx.push(encodeDataPacket(s.sessionId, 0, 0, bytes(199)))).toMatchObject({ reason: "bad-length" });
    expect(rx.push(encodeDataPacket(s.sessionId, 9, 0, bytes(200)))).toMatchObject({ reason: "bad-block" });
    expect(rx.push(encodeDataPacket(s.sessionId, 0, 5, bytes(200)))).toMatchObject({ reason: "bad-esi" });
    expect(rx.push(bytes(300))).toMatchObject({ status: "rejected" });
    expect(rx.status.packets.rejected).toBe(4);
    expect(rx.status.symbolsRecovered).toBe(0);
  });
  it("enforces size limits before allocating", async () => {
    const meta = encodeMeta({ originalLength: 2 ** 39, sha256: new Uint8Array(32), name: "huge", mime: "a/b" });
    const huge = encodeManifest({
      sessionId: 1,
      flags: 0,
      transport: "rlf",
      compression: 0,
      symbolSize: 4096,
      maxBlockSymbols: 8192,
      transferLength: 2 ** 39,
      metaBytes: meta,
      extensions: [],
    });
    const rx = new Receiver();
    expect(rx.push(huge)).toMatchObject({ status: "rejected", reason: "over-limit" });
    expect(rx.status.state).toBe("idle");
    // Small payload that claims to inflate into something enormous.
    const m2 = encodeMeta({ originalLength: 2 ** 39, sha256: new Uint8Array(32), name: "bomb", mime: "a/b" });
    const bomb = encodeManifest({
      sessionId: 2,
      flags: 1,
      transport: "rlf",
      compression: 1,
      symbolSize: 100,
      maxBlockSymbols: 10,
      transferLength: 500,
      metaBytes: m2,
      extensions: [],
    });
    expect(new Receiver().push(bomb)).toMatchObject({ status: "rejected", reason: "over-limit" });
    // Uncompressed transfer whose declared size disagrees with its length.
    const m3 = encodeMeta({ originalLength: 999, sha256: new Uint8Array(32), name: "x", mime: "a/b" });
    const lie = encodeManifest({
      sessionId: 3,
      flags: 0,
      transport: "rlf",
      compression: 0,
      symbolSize: 100,
      maxBlockSymbols: 10,
      transferLength: 500,
      metaBytes: m3,
      extensions: [],
    });
    expect(new Receiver().push(lie)).toMatchObject({ status: "rejected" });
  });
  it("a compressed stream that inflates past its declared size is refused", async () => {
    const zeros = new Uint8Array(200_000);
    const s = await createSender(zeros, { ...BASE, compression: "deflate" });
    const p = parsePacket(s.manifestPacket);
    if (p.type !== "manifest") throw new Error();
    // Forge a manifest claiming the file is only 100 bytes long.
    const forged = encodeManifest({ ...p.manifest, metaBytes: encodeMeta({ originalLength: 100, sha256: new Uint8Array(32), name: "z", mime: "a/b" }) });
    const rx = new Receiver();
    rx.push(forged);
    for (let n = 1; !rx.assembled; n++) rx.push(s.frame(n).bytes);
    await expect(rx.finalize()).rejects.toThrow(IntegrityError);
  });
  it("packets that fail validation never change recovered data", async () => {
    const file = bytes(6000, 4);
    const s = await createSender(file, BASE);
    const rx = new Receiver();
    for (let n = 0; !rx.assembled; n++) {
      const good = s.frame(n).bytes;
      for (let k = 0; k < 3; k++) {
        const bad = good.slice();
        bad[(n * 31 + k * 7) % bad.length]! ^= 1 << k;
        expect(rx.push(bad).status).toBe("rejected");
      }
      rx.push(good);
    }
    expect(bytesEqual((await rx.finalize()).bytes, file)).toBe(true);
  });
  it("ignores further packets once complete", async () => {
    const r = await transfer(bytes(1000));
    expect(r.receiver.push(r.sender.frame(1).bytes).status).toBe("redundant");
    expect(r.receiver.status.state).toBe("verified");
  });
  it("finalize refuses to run before the transfer is complete", async () => {
    const s = await createSender(bytes(5000), BASE);
    const rx = new Receiver();
    rx.push(s.frame(0).bytes);
    rx.push(s.frame(1).bytes);
    await expect(rx.finalize()).rejects.toThrow(/cannot finalize/);
  });
});

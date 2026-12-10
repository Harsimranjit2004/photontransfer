import { describe, expect, it } from "vitest";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  AuthenticationError,
  bytesEqual,
  createSender,
  decodeMeta,
  deriveKey,
  FALLBACK_NAME,
  IntegrityError,
  NONCE_META,
  parsePacket,
  Receiver,
  sanitizeFilename,
  sanitizeMime,
  toHex,
  utf8,
} from "@photon/core";
import { encodeManifest, encodeMeta, PacketError } from "@photon/core";
import { BASE, bytes, transfer } from "./helpers.ts";

const FAST = { kdfIterations: 100_000 };

describe("encryption", () => {
  it("round-trips with the right password", async () => {
    const file = bytes(20_000, 5);
    const r = await transfer(file, { password: "pässwörd ✓", ...FAST });
    expect(bytesEqual(r.file!.bytes, file)).toBe(true);
    expect(r.sender.manifest.transferLength).toBe(file.length + 16);
  });
  it("hides the file name, type, digest and contents from observers", async () => {
    const secret = utf8("TOP-SECRET-MARKER ".repeat(200));
    const s = await createSender(secret, { ...BASE, name: "secret-plans.txt", mime: "text/plain", password: "pw-123456", ...FAST });
    let all = "";
    for (let n = 0; n < s.framesForOnePass + 10; n++) all += String.fromCharCode(...s.frame(n).bytes);
    expect(all).not.toContain("TOP-SECRET");
    expect(all).not.toContain("secret-plans");
    expect(all).not.toContain("text/plain");
    const p = parsePacket(s.manifestPacket);
    expect(
      p.type === "manifest" &&
        (() => {
          try {
            decodeMeta(p.manifest.metaBytes);
            return "parsed";
          } catch {
            return "opaque";
          }
        })(),
    ).toBe("opaque");
  });
  it("reports a wrong password without decrypting anything, and accepts the right one afterwards", async () => {
    const file = bytes(4000);
    const s = await createSender(file, { ...BASE, password: "right", ...FAST });
    const rx = new Receiver();
    rx.push(s.manifestPacket);
    expect(rx.status).toMatchObject({ encrypted: true, locked: true, file: null });
    expect(await rx.unlock("wrong")).toBe(false);
    expect(rx.status.locked).toBe(true);
    expect(await rx.unlock("right")).toBe(true);
    expect(rx.status.file).toMatchObject({ name: "test.bin", size: 4000 });
    for (let n = 1; !rx.assembled; n++) rx.push(s.frame(n).bytes);
    expect(bytesEqual((await rx.finalize()).bytes, file)).toBe(true);
  });
  it("cannot finalize an encrypted transfer without the password", async () => {
    const s = await createSender(bytes(1000), { ...BASE, password: "pw", ...FAST });
    const rx = new Receiver();
    for (let n = 0; !rx.assembled; n++) rx.push(s.frame(n).bytes);
    await expect(rx.finalize()).rejects.toThrow(/password required/);
    expect(rx.status.state).toBe("assembled"); // still recoverable once unlocked
    expect(await rx.unlock("pw")).toBe(true);
    expect((await rx.finalize()).verified).toBe(true);
  });
  it("detects ciphertext substituted by an attacker who does not know the password", async () => {
    const s = await createSender(bytes(3000, 1), { ...BASE, password: "pw", sessionId: 5, ...FAST });
    const evil = await createSender(bytes(3016, 2), { ...BASE, sessionId: 5 });
    const rx = new Receiver();
    rx.push(s.manifestPacket);
    for (let n = 1; !rx.assembled; n++) {
      const f = evil.frame(n);
      if (f.kind !== "manifest") rx.push(f.bytes);
    }
    await rx.unlock("pw");
    await expect(rx.finalize()).rejects.toThrow(IntegrityError);
    expect(rx.status.state).toBe("failed");
  });
  it("binds metadata to the manifest header (tampering with cleartext fields breaks authentication)", async () => {
    const s = await createSender(bytes(3000), { ...BASE, password: "pw", ...FAST });
    const p = parsePacket(s.manifestPacket);
    if (p.type !== "manifest") throw new Error();
    const key = await deriveKey("pw", p.manifest.kdf!.salt, p.manifest.kdf!.iterations);
    await expect(aesGcmDecrypt(key, NONCE_META, p.manifest.metaBytes, utf8("different aad"))).rejects.toThrow(AuthenticationError);
  });
  it("uses a fresh salt, key and session for every transfer", async () => {
    const f = bytes(500);
    const a = await createSender(f, { ...BASE, password: "pw", ...FAST });
    const b = await createSender(f, { ...BASE, password: "pw", ...FAST });
    expect(toHex(a.manifest.kdf!.salt)).not.toBe(toHex(b.manifest.kdf!.salt));
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(toHex(a.dataPacket(0, 0))).not.toBe(toHex(b.dataPacket(0, 0)));
  });
  it("refuses manifests with out-of-range KDF cost", async () => {
    await expect(createSender(bytes(10), { ...BASE, password: "pw", kdfIterations: 10 })).rejects.toThrow();
    await expect(createSender(bytes(10), { ...BASE, password: "pw", kdfIterations: 1e9 })).rejects.toThrow();
  });
  it("AES-GCM helpers authenticate", async () => {
    const key = await deriveKey("k", new Uint8Array(16), 100_000);
    const ct = await aesGcmEncrypt(key, NONCE_META, utf8("hello"), utf8("aad"));
    expect(new TextDecoder().decode(await aesGcmDecrypt(key, NONCE_META, ct, utf8("aad")))).toBe("hello");
    ct[0]! ^= 1;
    await expect(aesGcmDecrypt(key, NONCE_META, ct, utf8("aad"))).rejects.toThrow(AuthenticationError);
    await expect(aesGcmDecrypt(key, NONCE_META, new Uint8Array(3), utf8("aad"))).rejects.toThrow(AuthenticationError);
  });
});

describe("file name sanitisation", () => {
  const cases: Array<[string, string]> = [
    ["report.pdf", "report.pdf"],
    ["../../etc/passwd", "passwd"],
    ["..\\..\\Windows\\system32\\evil.dll", "evil.dll"],
    ["/abs/path/file.txt", "file.txt"],
    ["C:\\Users\\me\\x.txt", "x.txt"],
    [".bashrc", "bashrc"],
    ["...", FALLBACK_NAME],
    ["", FALLBACK_NAME],
    ["CON", "_CON"],
    ["nul.txt", "_nul.txt"],
    ['a<b>c:d|e?f*g".txt', "a_b_c_d_e_f_g_.txt"],
    ["new\nline\u0000.txt", "newline.txt"],
    ["trailing. . ", "trailing"],
    ["evil\u202Etxt.exe", "eviltxt.exe"],
    ["日本語のファイル名.pdf", "日本語のファイル名.pdf"],
    ["emoji 🎉 file.png", "emoji 🎉 file.png"],
  ];
  for (const [input, want] of cases) it(JSON.stringify(input), () => expect(sanitizeFilename(input)).toBe(want));
  it("limits length while keeping the extension and valid UTF-8", () => {
    const out = sanitizeFilename("é".repeat(500) + ".tar.gz");
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(120);
    expect(out.endsWith(".gz")).toBe(true);
    expect(out).not.toContain("\ufffd");
  });
  it("normalises MIME types", () => {
    expect(sanitizeMime("Image/PNG")).toBe("image/png");
    expect(sanitizeMime("text/html; charset=x")).toBe("application/octet-stream");
    expect(sanitizeMime("<script>")).toBe("application/octet-stream");
    expect(sanitizeMime("")).toBe("application/octet-stream");
  });
});

describe("hostile manifests cannot make the receiver allocate without bound", () => {
  const meta = (len: number) => encodeMeta({ originalLength: len, sha256: new Uint8Array(32), name: "x", mime: "" });
  it("refuses a manifest describing thousands of maximum-size blocks of one-byte symbols", () => {
    // 64 MiB of 1-byte symbols in 8192-symbol blocks: about 8 MiB of elimination matrix per block, 8192 blocks.
    const len = 64 * 1024 * 1024;
    const m = encodeManifest({
      sessionId: 7,
      flags: 0,
      transport: "rlf",
      compression: 0,
      symbolSize: 1,
      maxBlockSymbols: 8192,
      transferLength: len,
      metaBytes: meta(len),
      extensions: [],
    });
    const rx = new Receiver();
    const before = process.memoryUsage().arrayBuffers;
    const r = rx.push(m);
    expect(r).toMatchObject({ status: "rejected", reason: "over-limit" });
    expect(rx.status.state).toBe("idle");
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(1 << 20);
  });
  it("accepts the largest ordinary transfer the default limits allow", () => {
    const len = 64 * 1024 * 1024;
    const m = encodeManifest({
      sessionId: 8,
      flags: 0,
      transport: "rlf",
      compression: 0,
      symbolSize: 100,
      maxBlockSymbols: 1024,
      transferLength: len,
      metaBytes: meta(len),
      extensions: [],
    });
    expect(new Receiver().push(m).status).toBe("manifest");
  });
  it("honours an explicit decoder memory ceiling", () => {
    const len = 1024 * 1024;
    const m = encodeManifest({
      sessionId: 9,
      flags: 0,
      transport: "rlf",
      compression: 0,
      symbolSize: 1000,
      maxBlockSymbols: 1024,
      transferLength: len,
      metaBytes: meta(len),
      extensions: [],
    });
    expect(new Receiver({ limits: { maxDecoderBytes: 512 * 1024 } }).push(m)).toMatchObject({ status: "rejected", reason: "over-limit" });
    expect(new Receiver({ limits: { maxDecoderBytes: 4 * 1024 * 1024 } }).push(m).status).toBe("manifest");
  });
  it("rejects manifest packets larger than any optical frame could carry", () => {
    const ext = Array.from({ length: 20 }, (_, i) => ({ type: i + 1, value: new Uint8Array(255) }));
    const m = encodeManifest({
      sessionId: 9,
      flags: 0,
      transport: "rlf",
      compression: 0,
      symbolSize: 100,
      maxBlockSymbols: 64,
      transferLength: 10,
      metaBytes: meta(10),
      extensions: ext,
    });
    expect(m.length).toBeGreaterThan(4112);
    let code = "";
    try {
      parsePacket(m);
    } catch (e) {
      code = (e as PacketError).code;
    }
    expect(code).toBe("limit");
  });
});

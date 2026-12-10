import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Rng } from "@photon/core";

const CLI = join(import.meta.dirname, "../../cli/src/main.ts");
const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
};

describe("photon CLI", () => {
  const dir = mkdtempSync(join(tmpdir(), "photon-cli-"));
  const input = join(dir, "input file.bin");
  writeFileSync(input, new Rng(12).bytes(25_000));

  it("prints help", () => {
    const r = run("--help");
    expect(r.code).toBe(0);
    expect(r.out).toContain("encode <file>");
  });
  it("encode -> inspect -> decode -> verify", () => {
    const stream = join(dir, "a.potp");
    const enc = run("encode", input, "-o", stream, "--json", "--session", "c0ffee01").json();
    expect(enc).toMatchObject({ sessionId: "c0ffee01", transport: "rlf", originalBytes: 25000 });
    const insp = run("inspect", stream, "--json", "--frames", "2").json();
    expect(insp.packets[0]).toMatchObject({ type: "MANIFEST", valid: true });
    expect(insp.packets[1]).toMatchObject({ type: "DATA", esi: 0 });
    const dec = run("decode", stream, "-o", join(dir, "out1"), "--json").json();
    expect(dec).toMatchObject({ success: true, verified: true, bytes: 25000 });
    expect(run("verify", input, dec.output, "--json").json().identical).toBe(true);
  });
  it("render PNG frames -> scan, encrypted, with real QR decoding", () => {
    const frames = join(dir, "frames");
    const ren = run("render", input, "-o", frames, "--profile", "compat", "--password", "s3cret", "--json").json();
    expect(ren.format).toBe("png");
    expect(ren.encrypted).toBe(true);
    const noPw = run("scan", frames, "-o", join(dir, "out2"));
    expect(noPw.code).toBe(64);
    const bad = run("scan", frames, "-o", join(dir, "out2"), "--password", "nope", "--json");
    expect(bad.code).toBe(3);
    expect(bad.json().success).toBe(false);
    const ok = run("scan", frames, "-o", join(dir, "out2"), "--password", "s3cret", "--json").json();
    expect(ok.verified).toBe(true);
    expect(readFileSync(ok.output).equals(readFileSync(input))).toBe(true);
  });
  it("render Y4M video -> scan", () => {
    const video = join(dir, "v.y4m");
    expect(run("render", input, "-o", video, "--json").json().format).toBe("y4m");
    expect(run("scan", video, "-o", join(dir, "out3"), "--json").json().verified).toBe(true);
  });
  it("an incomplete capture yields no file and a non-zero exit code", () => {
    const stream = join(dir, "short.potp");
    run("encode", input, "-o", stream, "--frames", "10");
    const r = run("decode", stream, "-o", join(dir, "out4"), "--json");
    expect(r.code).toBe(2);
    expect(r.json()).toMatchObject({ success: false });
  });
  it("simulate reports success rates as JSON", () => {
    const r = run("simulate", "--loss", "0.2", "--trials", "5", "--size", "30000", "--json").json();
    expect(r).toMatchObject({ kind: "transport-simulation", trials: 5, successes: 5 });
    expect(r.receptionOverhead.median).toBeLessThan(0.1);
  });
  it("verify detects differences and bad usage is reported", () => {
    const other = join(dir, "other.bin");
    writeFileSync(other, "different");
    expect(run("verify", input, other).code).toBe(1);
    expect(run("frobnicate").code).toBe(64);
    expect(run("encode", input, "--qr-version", "99").code).toBe(64);
    expect(run("inspect", "50ff", "--json").json().valid).toBe(false);
  });
});

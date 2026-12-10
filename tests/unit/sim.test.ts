import { describe, expect, it } from "vitest";
import { Rng } from "@photon/core";
import { DEFAULT_DECODER, decodeImage, encodeFrame, grayToRgba, packetCapacity, rasterize } from "@photon/qr";
import {
  addNoise,
  Channel,
  cropCenter,
  decodePng,
  encodeGrayPng,
  gaussianBlur,
  homography,
  IDEAL_POSE,
  impair,
  jpegArtifacts,
  LossProcess,
  mixFrames,
  motionBlur,
  parseY4m,
  poseQuad,
  project,
  runOpticalTrial,
  runTransportTrial,
  tone,
  y4mFrame,
  y4mHeader,
} from "@photon/sim";

const file = new Rng(1).bytes(20_000);

describe("loss models", () => {
  it("produce the configured long-run loss rate", () => {
    for (const spec of [
      { kind: "random", rate: 0.2 },
      { kind: "burst", rate: 0.2, burst: 10 },
      { kind: "burst", rate: 0.5, burst: 30 },
      { kind: "periodic", period: 10, gap: 3 },
    ] as const) {
      const p = new LossProcess(spec, new Rng(4));
      let lost = 0;
      const N = 200_000;
      for (let i = 0; i < N; i++) if (p.next()) lost++;
      const want = spec.kind === "periodic" ? 0.3 : spec.rate;
      expect(Math.abs(lost / N - want)).toBeLessThan(0.02);
    }
  });
  it("burst losses really are bursty", () => {
    const p = new LossProcess({ kind: "burst", rate: 0.2, burst: 10 }, new Rng(5));
    let runs = 0;
    let lost = 0;
    let prev = false;
    for (let i = 0; i < 200_000; i++) {
      const l = p.next();
      if (l) lost++;
      if (l && !prev) runs++;
      prev = l;
    }
    expect(lost / runs).toBeGreaterThan(8);
    expect(lost / runs).toBeLessThan(12);
  });
  it("channels are reproducible for a seed", () => {
    const run = (): string => {
      const ch = new Channel({ loss: { kind: "random", rate: 0.3 }, duplicate: 0.2, reorderWindow: 4, corrupt: 0.1 }, 9);
      let out = "";
      for (let i = 0; i < 200; i++) for (const p of ch.send(Uint8Array.of(i, i, i, i))) out += p.join(",") + ";";
      return out;
    };
    expect(run()).toBe(run());
  });
});

describe("transport simulation", () => {
  const sender = { name: "s.bin", symbolSize: 500, compression: "none" as const };
  it("RLF survives every impairment at once", async () => {
    const r = await runTransportTrial({
      file,
      sender,
      channel: {
        loss: { kind: "burst", rate: 0.3, burst: 6 },
        duplicate: 0.2,
        reorderWindow: 7,
        corrupt: 0.1,
        lateStart: 30,
        interruption: { at: 50, length: 25 },
      },
      seed: 2,
      maxFrames: 2000,
    });
    expect(r.success).toBe(true);
    expect(r.packets.rejected).toBeGreaterThan(0); // corrupted packets were caught by the CRC
    expect(r.packets.duplicate).toBeGreaterThan(0);
  });
  it("reports failure honestly when the budget is too small", async () => {
    const r = await runTransportTrial({ file, sender, channel: { loss: { kind: "random", rate: 0.5 } }, seed: 2, maxFrames: 45 });
    expect(r).toMatchObject({ success: false, verified: false, error: "budget exhausted" });
  });
  it("RLF reception overhead stays under 5% at K=40 across loss rates", async () => {
    for (const rate of [0, 0.2, 0.5]) {
      const overheads = [];
      for (let seed = 0; seed < 20; seed++) {
        const r = await runTransportTrial({
          file,
          sender: { ...sender, sessionId: seed + 1 },
          channel: { loss: rate ? { kind: "random", rate } : { kind: "none" } },
          seed,
          maxFrames: 1000,
        });
        expect(r.success).toBe(true);
        overheads.push(r.receptionOverhead);
      }
      expect(overheads.reduce((a, b) => a + b) / overheads.length).toBeLessThan(0.05);
    }
  });
});

describe("optical transforms", () => {
  const qr = rasterize(
    encodeFrame(
      Uint8Array.from({ length: 300 }, (_, i) => (i ? i & 255 : 0x50)),
      { version: 0, ecc: "M", encoding: "binary" },
    ),
    4,
  );
  const decodes = async (img: typeof qr): Promise<boolean> => (await decodeImage(grayToRgba(img), DEFAULT_DECODER)).length === 1;
  const scene = (pose = IDEAL_POSE) => project(qr, poseQuad(pose, 800, 600), 800, 600);

  it("homography maps the corners it was solved for", () => {
    const from = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ] as const;
    const to = [
      { x: 3, y: 4 },
      { x: 40, y: 6 },
      { x: 44, y: 50 },
      { x: 1, y: 38 },
    ] as const;
    const H = homography([...from], [...to]);
    from.forEach((p, i) => {
      const w = H[6]! * p.x + H[7]! * p.y + H[8]!;
      expect((H[0]! * p.x + H[1]! * p.y + H[2]!) / w).toBeCloseTo(to[i]!.x, 6);
      expect((H[3]! * p.x + H[4]! * p.y + H[5]!) / w).toBeCloseTo(to[i]!.y, 6);
    });
  });
  it("a mildly distorted capture still decodes with the real decoder", async () => {
    expect(await decodes(scene())).toBe(true);
    expect(await decodes(scene({ fill: 0.8, rotation: 12, yaw: 20, pitch: -10 }))).toBe(true);
    expect(await decodes(gaussianBlur(scene(), 1))).toBe(true);
    expect(await decodes(jpegArtifacts(scene(), 60))).toBe(true);
    expect(await decodes(addNoise(scene(), 12, new Rng(1)))).toBe(true);
    expect(await decodes(tone(scene(), -40, 0.6))).toBe(true);
    expect(await decodes(impair(scene(), { blurSigma: 0.8, noiseSigma: 6, jpegQuality: 75, brightness: 15, contrast: 0.85 }, new Rng(2)))).toBe(true);
  });
  it("severe impairments make it undecodable (the simulator can say no)", async () => {
    expect(await decodes(gaussianBlur(scene(), 9))).toBe(false);
    expect(await decodes(motionBlur(scene(), 40, 20))).toBe(false);
    expect(await decodes(cropCenter(scene(), 0.4))).toBe(false);
    expect(await decodes(scene({ fill: 0.12, rotation: 0, yaw: 0, pitch: 0 }))).toBe(false);
    const other = project(
      rasterize(
        encodeFrame(
          Uint8Array.from({ length: 300 }, () => 0x50),
          { version: 0, ecc: "M", encoding: "binary" },
        ),
        4,
      ),
      poseQuad(IDEAL_POSE, 800, 600),
      800,
      600,
    );
    expect(await decodes(mixFrames(scene(), other, () => 0.5))).toBe(false); // two frames blended half and half
    expect(await decodes(mixFrames(scene(), other, () => 0.1))).toBe(true); // mostly one frame
  });
  it("PNG and Y4M helpers round-trip pixels", () => {
    const png = decodePng(encodeGrayPng(qr));
    expect(png.width).toBe(qr.width);
    expect(png.data[0]).toBe(255);
    const even = { width: 64, height: 48, data: new Rng(3).bytes(64 * 48) };
    const buf = Buffer.concat([y4mHeader(64, 48, 15), y4mFrame(even), y4mFrame(even)]);
    const v = parseY4m(buf);
    expect(v).toMatchObject({ width: 64, height: 48, fps: 15, frames: 2 });
    expect(Buffer.from(v.frame(1).data).equals(Buffer.from(even.data))).toBe(true);
    expect(() => parseY4m(new Uint8Array(20))).toThrow();
  });
});

describe("optical simulation, end to end", () => {
  it("transfers a file through simulated optics with a rolling shutter and verifies it", async () => {
    const v = 18;
    const r = await runOpticalTrial({
      file: new Rng(8).bytes(6000),
      sender: { name: "o.bin", symbolSize: packetCapacity(v, "L", "binary") - 16, compression: "none" },
      display: { fps: 12, scale: 4, frame: { version: v, ecc: "L", encoding: "binary" } },
      camera: {
        width: 960,
        height: 720,
        fps: 30,
        exposureMs: 10,
        readoutMs: 20,
        phase: 0.4,
        pose: { fill: 0.85, rotation: 4, yaw: 10, pitch: 5 },
        impairments: { blurSigma: 0.7, noiseSigma: 5, jpegQuality: 80 },
      },
      decoder: DEFAULT_DECODER,
      seed: 3,
      maxSeconds: 20,
    });
    expect(r.success).toBe(true);
    expect(r.verified).toBe(true);
    expect(r.goodputBps).toBeGreaterThan(500);
    expect(r.framesDecoded).toBeLessThanOrEqual(r.framesCaptured);
  });
  it("fails cleanly when the code is too small to resolve", async () => {
    const r = await runOpticalTrial({
      file: new Rng(8).bytes(3000),
      sender: { name: "o.bin", symbolSize: packetCapacity(30, "L", "binary") - 16, compression: "none" },
      display: { fps: 12, scale: 3, frame: { version: 30, ecc: "L", encoding: "binary" } },
      camera: {
        width: 640,
        height: 480,
        fps: 30,
        exposureMs: 10,
        readoutMs: 10,
        phase: 0,
        pose: { fill: 0.3, rotation: 0, yaw: 0, pitch: 0 },
        impairments: {},
      },
      decoder: DEFAULT_DECODER,
      seed: 3,
      maxSeconds: 1.5,
    });
    expect(r).toMatchObject({ success: false, verified: false, goodputBps: 0 });
  });
});

describe("animated GIF container", () => {
  it("round-trips QR frames and a worst-case noise frame exactly", async () => {
    const { decodeGif, encodeGif } = await import("@photon/sim");
    const rng = new Rng(21);
    const packets = Array.from({ length: 5 }, () => rng.bytes(700));
    const frames = packets.map((p) => rasterize(encodeFrame(p, { version: 20, ecc: "L", encoding: "binary" }), 3));
    // Random pixels force LZW dictionary resets (more than 4096 codes).
    frames.push({
      width: frames[0]!.width,
      height: frames[0]!.height,
      data: Uint8Array.from({ length: frames[0]!.data.length }, () => (rng.int(2) ? 255 : 0)),
    });
    const gif = encodeGif(frames, 10);
    expect(String.fromCharCode(...gif.subarray(0, 6))).toBe("GIF89a");
    const back = decodeGif(gif);
    expect(back.fps).toBe(10);
    expect(back.frames).toHaveLength(frames.length);
    back.frames.forEach((f, i) => expect(Buffer.from(f.data).equals(Buffer.from(frames[i]!.data))).toBe(true));
    const decoded = await decodeImage(grayToRgba(back.frames[2]!), DEFAULT_DECODER);
    expect(Buffer.from(decoded[0]!.packet).equals(Buffer.from(packets[2]!))).toBe(true);
  });
  it("rejects files that are not GIFs", async () => {
    const { decodeGif } = await import("@photon/sim");
    expect(() => decodeGif(new Uint8Array(40))).toThrow(/not a GIF/);
  });
});

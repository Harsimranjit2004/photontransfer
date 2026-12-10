# Developer API reference

This is the reference for the three library packages, the `photon` command-line tool and the `.potp` stream file. It follows the source at version 0.1.0.
The packages are private workspace packages (not published to npm); import them by name from inside this repository.

The normative description of the wire format is under `docs/protocol/`. The summaries here are for orientation.

Contents:

1. [`@photon/core`](#photoncore)
2. [`@photon/qr`](#photonqr)
3. [`@photon/sim`](#photonsim)
4. [Command-line reference](#command-line-reference)
5. [The `.potp` packet stream file](#the-potp-packet-stream-file)
6. [Platform integration](#platform-integration)

## @photon/core

The protocol engine. It uses only typed arrays, WebCrypto (`globalThis.crypto`), `TextEncoder`/`TextDecoder` and `performance.now()`, so it runs in
browsers, Web Workers and Node without change. WebCrypto requires a secure context in browsers.

### Sending

```ts
function createSender(file: Uint8Array, opts: SenderOptions): Promise<Sender>;

interface SenderOptions {
  name: string;
  mime?: string; // default "application/octet-stream"
  transport?: "rlf" | "lt" | "seq"; // default "rlf"
  symbolSize: number; // payload bytes per data packet (T), 1..4096
  maxBlockSymbols?: number; // source symbols per block (K_max), default 1024, max 8192
  compression?: "auto" | "none" | "deflate"; // default "auto"
  password?: string; // non-empty string enables encryption
  kdfIterations?: number; // default 600_000; allowed range 100_000..10_000_000
  manifestInterval?: number; // one manifest every n frames, integer >= 2, default 23 (DEFAULT_MANIFEST_INTERVAL)
  sessionId?: number; // fixed 32-bit id for reproducible output; random if omitted
  salt?: Uint8Array; // fixed 16-byte salt, for test vectors ONLY; never reuse with the same password
  maxPacketBytes?: number; // largest packet a frame can carry; default symbolSize + 16
  bundle?: boolean; // marks the payload as a ZIP of several files (informational flag)
}
```

`createSender` hashes the file, decides on compression, derives the key and encrypts if a password is given, and builds the manifest. It throws
`SenderConfigError` when the configuration cannot work (symbol does not fit the frame, frame too small for a manifest, invalid manifest interval, or a field
out of range).

```ts
class Sender {
  readonly manifest: Manifest;
  readonly manifestPacket: Uint8Array;
  readonly plan: BlockPlan; // totalSymbols, blockCount, blockK[], blockStart[]
  readonly stats: SenderStats; // sizes, compression decision, timings
  readonly transport: "rlf" | "lt" | "seq";
  readonly sessionId: number;
  readonly manifestInterval: number;

  get packetBytes(): number; // symbolSize + 16
  get framesForOnePass(): number; // frames until a loss-free receiver holds every source symbol
  frame(n: number): Frame; // n-th frame of the endless schedule, n >= 0
  dataPacket(block: number, esi: number): Uint8Array; // one encoding symbol as a DATA packet
}

interface Frame {
  index: number;
  kind: "manifest" | "source" | "repair";
  block: number;
  esi: number;
  bytes: Uint8Array; // the packet to put in a QR code
}
```

`frame(n)` is a pure function of `n`. The buffer returned for a repair symbol is a view into scratch memory that the next call overwrites; copy it
(`bytes.slice()`) if you keep it.

Example:

```ts
import { createSender } from "@photon/core";
import { PROFILES, symbolSizeFor } from "@photon/qr";

const p = PROFILES.balanced;
const symbolSize = symbolSizeFor(p.version, p.ecc, p.encoding);
const sender = await createSender(fileBytes, {
  name: "report.pdf",
  mime: "application/pdf",
  symbolSize,
  maxPacketBytes: symbolSize + 16,
  password: "correct horse battery staple", // omit for an unencrypted transfer
});

for (let n = 0; n < sender.framesForOnePass * 1.3; n++) {
  const { kind, bytes } = sender.frame(n);
  show(bytes); // hand to @photon/qr
}
```

### Receiving

```ts
class Receiver {
  constructor(opts?: ReceiverOptions);
  push(raw: Uint8Array, now?: number): PushResult; // never throws on malformed input
  get assembled(): boolean; // every block decoded; finalize() can run
  unlock(password: string): Promise<boolean>; // false = wrong password
  finalize(): Promise<ReceivedFile>; // throws IntegrityError rather than return bad data
  get status(): ReceiverStatus;
}

interface ReceiverOptions {
  limits?: Partial<ReceiverLimits>;
  ltDecoder?: "gauss" | "peel"; // decoder for the LT transport; default "gauss"
  sessionId?: number; // accept only this session id
}
```

`push` takes one packet (the bytes recovered from one QR code) and reports what happened to it:

| `status`          | Meaning                                                                      |
| ----------------- | ---------------------------------------------------------------------------- |
| `manifest`        | First valid manifest of a session; the receiver is now bound to that session |
| `manifest-repeat` | The same manifest again                                                      |
| `useful`          | A data packet that increased what is known about its block                   |
| `redundant`       | Valid but not needed (linearly dependent, or the block is already solved)    |
| `duplicate`       | The same encoding symbol was seen before                                     |
| `buffered`        | Data held until the session's manifest arrives                               |
| `foreign`         | Belongs to a session other than the active (or pinned) one                   |
| `rejected`        | Failed validation; `reason` and `message` say why                            |

`reason` for a rejected packet is one of the parser codes (`too-short`, `bad-magic`, `unsupported-version`, `unknown-type`, `bad-crc`, `malformed`, `limit`)
or a session-level code (`conflict`, `bad-length`, `bad-block`, `bad-esi`, `over-limit`, `overflow`).

`ReceiverStatus.state` moves through:

| `state`     | Meaning                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------- |
| `idle`      | Nothing valid seen yet                                                                   |
| `buffering` | Data packets seen, manifest not yet                                                      |
| `receiving` | Manifest adopted, blocks being decoded                                                   |
| `assembled` | Every block decoded; waiting for `finalize()` (and for `unlock()` if encrypted)          |
| `verified`  | `finalize()` succeeded; the SHA-256 digest matched                                       |
| `failed`    | Decryption, decompression, size or digest check failed; create a new `Receiver` to retry |

Other `ReceiverStatus` fields: `sessionId`, `transport`, `encrypted`, `locked` (password still needed), `compressed`, `file` (`{ name, mime, size }`, null
until known, and until unlocked for encrypted transfers), `transferLength`, `symbolSize`, `totalSymbols`, `symbolsRecovered`, `blocksTotal`, `blocksDone`,
`packets` (counters: `valid`, `useful`, `redundant`, `duplicate`, `manifests`, `buffered`, `foreign`, `rejected`), `rejectedBy` (count per reason),
`otherSessions`, `error`, `firstPacketAt`, `completedAt`.

```ts
interface ReceivedFile {
  name: string; // sanitised
  mime: string; // sanitised
  bytes: Uint8Array;
  sha256: Uint8Array;
  verified: true;
  timings: { assembleMs: number; decryptMs: number; inflateMs: number; hashMs: number };
}
```

Example:

```ts
import { Receiver, IntegrityError } from "@photon/core";

const rx = new Receiver({ limits: { maxTransferBytes: 16 * 1024 * 1024 } });

for await (const packet of packetsFromCamera()) {
  rx.push(packet);
  if (rx.assembled) break;
}

if (rx.status.encrypted && !(await rx.unlock(password))) {
  throw new Error("wrong password"); // unlock() may be called again with another password
}
try {
  const file = await rx.finalize();
  save(file.name, file.bytes);
} catch (e) {
  if (e instanceof IntegrityError) {
    /* nothing was returned; start again with a new Receiver */
  }
}
```

`unlock()` may be called as soon as the manifest has been seen (`status.encrypted` is true), before the transfer completes. It throws if there is no
encrypted session. It throws `IntegrityError` and fails the receiver if the metadata authenticates but cannot be decoded, or if it violates a limit; a
wrong password only returns `false` and can be retried.

### Limits

```ts
interface ReceiverLimits {
  maxTransferBytes: number; // largest transmitted payload accepted           default 64 MiB
  maxFileBytes: number; // largest reconstructed file (inflate ceiling)       default 256 MiB
  maxPendingPackets: number; // packets buffered per session before a manifest default 4096
  maxPendingBytes: number; // bytes buffered per session before a manifest    default 8 MiB
  maxSessions: number; // sessions buffered before a manifest                 default 4
  maxDecoderBytes?: number; // working memory the block decoders may need      default max(32 MiB, 4 x maxTransferBytes)
}
const DEFAULT_LIMITS: ReceiverLimits;
```

`maxDecoderBytes` is checked when a manifest is adopted. The receiver computes, from the manifest alone, the memory every block decoder would need (symbol
storage rounded up to 4 bytes per symbol, plus a K x K bit matrix per block) and rejects the manifest with `over-limit` if the total is above the ceiling.
Nothing is allocated before that check. A manifest whose declared file size contradicts its transfer length is rejected as `malformed`.

Protocol constants exported from `limits.ts`:

| Constant                    | Value      | Meaning                                                                 |
| --------------------------- | ---------- | ----------------------------------------------------------------------- |
| `MAGIC`                     | `0x50`     | First byte of every packet                                              |
| `PROTOCOL_VERSION`          | 1          |                                                                         |
| `DATA_OVERHEAD`             | 16         | Bytes a DATA packet adds around its payload                             |
| `MAX_SYMBOL_SIZE`           | 4096       |                                                                         |
| `MAX_BLOCK_SYMBOLS`         | 8192       |                                                                         |
| `MAX_BLOCKS`                | 65535      |                                                                         |
| `MAX_TRANSFER_LENGTH`       | 2^40       | Hard protocol ceiling                                                   |
| `MAX_MANIFEST_BYTES`        | 4112       | Largest MANIFEST packet accepted; larger ones fail parsing with `limit` |
| `DEFAULT_MANIFEST_INTERVAL` | 23         | Sender default: one manifest every this many frames                     |
| `MAX_NAME_BYTES`            | 120        | UTF-8 bytes of file name in the manifest                                |
| `MAX_MIME_BYTES`            | 60         |                                                                         |
| `MIN_KDF_ITERATIONS`        | 100,000    | Manifests below this are rejected                                       |
| `MAX_KDF_ITERATIONS`        | 10,000,000 | Manifests above this are rejected                                       |
| `DEFAULT_KDF_ITERATIONS`    | 600,000    |                                                                         |
| `SALT_LEN`, `GCM_TAG_LEN`   | 16, 16     |                                                                         |

### Packets

```ts
function encodeDataPacket(sessionId: number, block: number, esi: number, payload: Uint8Array): Uint8Array;
function encodeManifest(m: Omit<Manifest, "version">): Uint8Array; // throws PacketError on invalid fields
function encodeMeta(meta: FileMeta): Uint8Array;
function decodeMeta(b: Uint8Array): FileMeta; // throws PacketError
function manifestAad(m): Uint8Array; // manifest header bytes used as AEAD associated data
function parsePacket(raw: Uint8Array): ParsedPacket; // throws PacketError
function describePacket(raw: Uint8Array): Record<string, unknown>; // never throws

type ParsedPacket = { type: "manifest"; manifest: Manifest; raw: Uint8Array } | { type: "data"; data: DataPacket; raw: Uint8Array };

class PacketError extends Error {
  readonly code: "too-short" | "bad-magic" | "unsupported-version" | "unknown-type" | "bad-crc" | "malformed" | "limit";
}
```

`DataPacket.payload` is a view into the buffer passed to `parsePacket`; copy it before retaining it.

All integers are big-endian. Every packet ends with a CRC-32C of everything before it.

DATA packet:

| Offset | Size | Field                                                 |
| ------ | ---- | ----------------------------------------------------- |
| 0      | 1    | Magic `0x50`                                          |
| 1      | 1    | Protocol version (high 4 bits), packet type 1 (low 4) |
| 2      | 4    | Session id                                            |
| 6      | 2    | Source block number                                   |
| 8      | 4    | Encoding symbol id (ESI)                              |
| 12     | T    | Payload (one symbol)                                  |
| 12 + T | 4    | CRC-32C                                               |

MANIFEST packet:

| Offset | Size | Field                                                                 |
| ------ | ---- | --------------------------------------------------------------------- |
| 0      | 1    | Magic `0x50`                                                          |
| 1      | 1    | Protocol version (high 4 bits), packet type 0 (low 4)                 |
| 2      | 4    | Session id                                                            |
| 6      | 1    | Flags: `0x01` compressed, `0x02` encrypted, `0x04` bundle             |
| 7      | 1    | Transport id: 0 `seq`, 1 `rlf`, 2 `lt`                                |
| 8      | 1    | Compression id: 0 none, 1 DEFLATE                                     |
| 9      | 2    | Symbol size T                                                         |
| 11     | 2    | Maximum source symbols per block                                      |
| 13     | 6    | Transfer length (bytes transmitted, after compression and encryption) |
| 19     | 21   | Only if encrypted: KDF id (1), iterations (4), salt (16)              |
| next   | 2    | Metadata length                                                       |
| next   | n    | Metadata                                                              |
| next   | ...  | Zero or more extensions: type (1), length (1), value                  |
| last   | 4    | CRC-32C                                                               |

Metadata is: original file length (6), SHA-256 of the original file (32), name length (1), name (UTF-8), MIME length (1), MIME type. In an encrypted
transfer the metadata field holds the AES-GCM ciphertext of that structure followed by the 16-byte tag. An extension type with the high bit set is critical:
a parser that does not know it rejects the manifest. Version 0.1.0 defines no extensions.

```ts
import { parsePacket, PacketError, describePacket } from "@photon/core";

try {
  const p = parsePacket(bytes);
  if (p.type === "data") console.log(p.data.block, p.data.esi, p.data.payload.length);
} catch (e) {
  if (e instanceof PacketError) console.log(e.code);
}
console.log(describePacket(bytes)); // field dump, with valid: false and an error code if it does not parse
```

### Other exports

| Module        | Exports                                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `plan.ts`     | `makePlan(transferLength, symbolSize, maxBlockSymbols): BlockPlan`                                                                        |
| `codes.ts`    | `rlfCoefficients`, `ltDegreeCdf`, `ltNeighbors`, `ltCoefficients`, `xorWords`, `wordsFor`                                                 |
| `decoders.ts` | `BlockDecoder` interface; `SeqBlockDecoder`, `GaussBlockDecoder`, `PeelBlockDecoder`                                                      |
| `compress.ts` | `chooseCompression(data, mode)`, `inflateExact(data, expectedLength)`, `DecompressionError`, `MIN_SAVING`                                 |
| `crypto.ts`   | `sha256`, `deriveKey`, `aesGcmEncrypt`, `aesGcmDecrypt`, `AuthenticationError`, `randomBytes`, `randomU32`, `NONCE_META`, `NONCE_PAYLOAD` |
| `filename.ts` | `sanitizeFilename`, `sanitizeMime`, `fitName`, `truncateUtf8`, `FALLBACK_NAME`                                                            |
| `prng.ts`     | `fmix32`, `symbolSeed`, `streamWord`, `Rng` (seeded generator for simulations and tests)                                                  |
| `crc32c.ts`   | `crc32c(data, start?, end?)`                                                                                                              |
| `bytes.ts`    | `concatBytes`, `toHex`, `fromHex`, `bytesEqual`, `readU16/32/48`, `writeU16/32/48`, `utf8`, `utf8Decode`                                  |

## @photon/qr

QR encoding, rasterising and decoding. Encoding and capacity arithmetic are synchronous and pure. Decoding loads a WebAssembly module on first use.

### Encoding and rasterising

```ts
type Ecc = "L" | "M" | "Q" | "H";
type FrameEncoding = "binary" | "base45";

interface FrameOptions {
  ecc: Ecc;
  version: number; // 1-40, or 0 to pick the smallest version that fits
  encoding: FrameEncoding;
}
interface QrMatrix {
  size: number; // modules per side
  version: number;
  modules: Uint8Array; // row-major, 1 = dark
}

function encodeFrame(packet: Uint8Array, opts: FrameOptions): QrMatrix; // throws FrameCapacityError
function rasterize(qr: QrMatrix, scale: number, quiet?: number): GrayImage; // quiet zone defaults to 4 modules
function grayToRgba(img: GrayImage): RgbaImage;

interface GrayImage {
  width: number;
  height: number;
  data: Uint8Array;
} // 0 = black, 255 = white
interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
```

`binary` puts the packet bytes directly into a byte-mode QR symbol. `base45` writes the marker character `:` followed by the Base45 (RFC 9285) text of the
packet into an alphanumeric-mode symbol, for decoders that can only return text.

### Decoding

```ts
interface DecoderOptions {
  tryHarder: boolean;
  tryRotate: boolean;
  tryInvert: boolean;
  tryDownscale: boolean;
  binarizer: "LocalAverage" | "GlobalHistogram";
}
const DEFAULT_DECODER: DecoderOptions; // thorough: tryHarder, tryRotate, tryDownscale
const FAST_DECODER: DecoderOptions; // clean, upright codes only

function decodeImage(image: RgbaImage, opts?: DecoderOptions, maxSymbols?: number): Promise<DecodedFrame[]>;
function configureDecoder(wasmUrl: string): void; // browsers: where the .wasm file is served
function warmUpDecoder(): Promise<void>; // instantiate the module before the first frame
function unwrapFrame(bytes: Uint8Array, text: string): { packet: Uint8Array; encoding: FrameEncoding } | null;

interface DecodedFrame {
  packet: Uint8Array; // still unvalidated: pass to Receiver.push
  encoding: "binary" | "base45";
  version: number;
  ecc: string;
  corners: [Point, Point, Point, Point]; // top-left, top-right, bottom-right, bottom-left
}
```

`decodeImage` returns at most `maxSymbols` (default 1) QR codes found in the image. It does not validate the packet.

Round trip:

```ts
import { encodeFrame, rasterize, grayToRgba, decodeImage } from "@photon/qr";

const qr = encodeFrame(sender.frame(1).bytes, { version: 22, ecc: "L", encoding: "binary" });
const image = grayToRgba(rasterize(qr, 4)); // 4 pixels per module
const [found] = await decodeImage(image);
receiver.push(found.packet);
```

In a browser bundle, call `configureDecoder(url)` with the URL of `zxing-wasm/reader/zxing_reader.wasm` served from your own origin before the first
`decodeImage`. In Node no configuration is needed.

### Profiles

```ts
interface Profile {
  id: "compat" | "balanced" | "fast";
  label: string;
  description: string;
  version: number;
  ecc: Ecc;
  encoding: FrameEncoding;
  fps: number;
}
const PROFILES: Record<"compat" | "balanced" | "fast", Profile>;
```

| id         | Label            | QR version | ECC | Modules   | Frame rate | Payload bytes per frame |
| ---------- | ---------------- | ---------- | --- | --------- | ---------- | ----------------------- |
| `compat`   | Compatibility    | 12         | M   | 65 x 65   | 8 fps      | 271                     |
| `balanced` | Balanced         | 22         | L   | 105 x 105 | 12 fps     | 987                     |
| `fast`     | High performance | 32         | L   | 145 x 145 | 15 fps     | 1936                    |

Payload bytes per frame is `symbolSizeFor(version, ecc, encoding)`: the QR byte capacity minus the 16-byte packet overhead. These are capacities, not
measured throughput. The profile values were chosen from simulation; they are not guarantees for any physical device.

### Capacity helpers

```ts
function modulesFor(version: number): number; // 17 + 4 * version
function dataCodewords(version: number, ecc: Ecc): number;
function byteCapacity(version: number, ecc: Ecc): number; // bytes in byte mode
function alnumCapacity(version: number, ecc: Ecc): number; // characters in alphanumeric mode
function packetCapacity(version: number, ecc: Ecc, encoding: FrameEncoding): number; // largest packet per frame
function versionFor(packetBytes: number, ecc: Ecc, encoding: FrameEncoding): number | null;
function symbolSizeFor(version: number, ecc: Ecc, encoding: FrameEncoding): number; // packetCapacity - 16
function validateFrameConfig(version: number, ecc: Ecc, encoding: FrameEncoding, fps: number): string | null;
const MIN_SYMBOL_SIZE = 96;
```

`validateFrameConfig` returns a human-readable problem, or `null` when the combination is usable (version 1-40, 1-60 fps, at least 96 payload bytes per
frame). Also exported: `base45Encode(data)`, `base45Decode(text)` (returns `null` for non-canonical input), `QUIET_ZONE`, `BASE45_MARKER`.

## @photon/sim

Deterministic simulators. Everything is seeded, so a trial is reproducible apart from wall-clock timings. Entry points: `@photon/sim` (everything),
`@photon/sim/transport` and `@photon/sim/channel` (no image dependencies; these are what the web Lab imports).

Results from this package are simulations. They are not measurements of physical devices.

### Channel models

```ts
type LossSpec =
  | { kind: "none" }
  | { kind: "random"; rate: number }
  | { kind: "burst"; rate: number; burst: number } // Gilbert-Elliott; mean burst length in frames
  | { kind: "periodic"; period: number; gap: number }; // `gap` frames lost every `period`

interface ChannelSpec {
  loss: LossSpec;
  duplicate?: number; // probability a delivered packet arrives twice
  reorderWindow?: number; // shuffle inside windows of this many packets
  corrupt?: number; // probability of 1-3 random bit flips (must then fail the CRC)
  lateStart?: number; // receiver misses the first n frames
  interruption?: { at: number; length: number };
}

class Channel {
  constructor(spec: ChannelSpec, seed: number);
  send(packet: Uint8Array): Uint8Array[]; // zero, one or several packets reach the receiver
  flush(): Uint8Array[]; // anything still held by the reorder window
}
function describeLoss(l: LossSpec): string;
```

### Transport trial

```ts
function runTransportTrial(spec: TransportTrialSpec): Promise<TransportTrialResult>;

interface TransportTrialSpec {
  file: Uint8Array;
  sender: SenderOptions;
  channel: ChannelSpec;
  seed: number;
  maxFrames: number; // give up after this many frames
  ltDecoder?: "gauss" | "peel";
  password?: string;
}
```

The result reports `success`, `verified`, `framesSent`, `packetsDelivered`, `sourceSymbols`, `dataPacketsUsed`, `receptionOverhead`
(`dataPacketsUsed / sourceSymbols - 1`), `framesPerSymbol`, `encodeMs`, `decodeMs`, `finalizeMs`, the receiver's packet counters and, on failure, `error`.

```ts
import { runTransportTrial } from "@photon/sim";
import { Rng } from "@photon/core";

const r = await runTransportTrial({
  file: new Rng(1).bytes(100 * 1024),
  sender: { name: "sim.bin", symbolSize: 987, transport: "rlf", compression: "none" },
  channel: { loss: { kind: "burst", rate: 0.2, burst: 8 }, duplicate: 0.05 },
  seed: 1,
  maxFrames: 400,
});
console.log(r.success, r.framesPerSymbol, r.receptionOverhead);
```

### Optical trial

```ts
function runOpticalTrial(spec: OpticalTrialSpec): Promise<OpticalTrialResult>;

interface OpticalTrialSpec {
  file: Uint8Array;
  sender: SenderOptions;
  display: { fps: number; scale: number; frame: FrameOptions }; // scale = display pixels per module
  camera: CameraSpec;
  decoder: DecoderOptions;
  seed: number;
  maxSeconds: number; // simulated time budget
  cpuSlowdown?: number; // model a receiver this many times slower; busy frames are dropped
}

interface CameraSpec {
  width: number;
  height: number;
  fps: number;
  exposureMs: number;
  readoutMs: number; // rolling-shutter readout time; 0 = global shutter
  phase: number; // offset of the first capture, as a fraction of a frame period
  pose: Pose;
  impairments: Impairments;
  background?: number; // grey level around the screen, default 40
}

interface Pose {
  fill: number; // fraction of the shorter camera dimension the code spans
  rotation: number; // in-plane, degrees
  yaw: number; // degrees
  pitch: number; // degrees
  offsetX?: number;
  offsetY?: number;
}
const IDEAL_POSE: Pose; // { fill: 0.9, rotation: 0, yaw: 0, pitch: 0 }

interface Impairments {
  blurSigma?: number;
  motionBlur?: number;
  motionAngle?: number;
  brightness?: number;
  contrast?: number;
  noiseSigma?: number;
  jpegQuality?: number;
  occlusion?: number; // fraction of the code's area covered at its lower-right corner
  crop?: number; // keep this centred fraction of the frame
}
```

The result reports `success`, `verified`, `seconds` (simulated), `goodputBps` (verified file bytes per simulated second, 0 on failure), `framesCaptured`,
`framesDropped`, `framesDecoded`, `decodeRate`, `usefulPackets`, `duplicatePackets`, `sourceSymbols`, `avgDecodeMs`, `qrVersion`, `qrModules`,
`pixelsPerModule` and, on failure, `error`.

```ts
import { runOpticalTrial, IDEAL_POSE } from "@photon/sim";
import { DEFAULT_DECODER, symbolSizeFor } from "@photon/qr";
import { Rng } from "@photon/core";

const frame = { version: 22, ecc: "L", encoding: "binary" } as const;
const r = await runOpticalTrial({
  file: new Rng(1).bytes(20_000),
  sender: { name: "sim.bin", symbolSize: symbolSizeFor(22, "L", "binary") },
  display: { fps: 12, scale: 4, frame },
  camera: {
    width: 1280,
    height: 720,
    fps: 30,
    exposureMs: 8,
    readoutMs: 16,
    phase: 0.37,
    pose: { ...IDEAL_POSE, rotation: 2, yaw: 6, pitch: 3 },
    impairments: { blurSigma: 0.6, noiseSigma: 4, jpegQuality: 90 },
  },
  decoder: DEFAULT_DECODER,
  seed: 1,
  maxSeconds: 30,
});
```

Lower-level pieces are exported too: `VirtualCamera`, the image transforms in `optics.ts` (`homography`, `poseQuad`, `project`, `gaussianBlur`, `motionBlur`,
`tone`, `addNoise`, `occlude`, `cropCenter`, `jpegArtifacts`, `mixFrames`, `impair`), Y4M helpers (`y4mHeader`, `y4mFrame`, `parseY4m`) and PNG helpers
(`encodeGrayPng`, `decodePng`).

## Command-line reference

Run the CLI with `npm run photon -- <command> [options]`, `node cli/src/main.ts <command> [options]`, or the `cli/bin/photon` launcher. It needs Node 22.18
or later and no build step.

```text
photon <command> [options]
```

### Commands

| Command                                                   | What it does                                                                                                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `encode <file> [-o out.potp]`                             | Writes the packet schedule to a `.potp` stream. Default output is `<file>.potp`.                                                                              |
| `render <file> -o <dir \| .gif \| .y4m \| .mp4 \| .webm>` | Renders the transmission as QR frames: PNG files in a directory, an animated GIF, or a video.                                                                 |
| `decode <input> [-o dir]`                                 | Reconstructs the file from a `.potp` stream, a PNG file, a directory of PNG frames, an animated GIF, or a video. Default output directory is the current one. |
| `scan <input> [-o dir]`                                   | Alias of `decode`.                                                                                                                                            |
| `inspect <file \| hex>`                                   | Prints the header fields of a packet file, a hex string, or the packets of a `.potp` stream.                                                                  |
| `simulate [file]`                                         | Runs transport trials (default) or, with `--optical`, optical trials. Uses seeded random data if no file is given.                                            |
| `benchmark [--smoke]`                                     | Runs `benchmarks/run-all.ts`.                                                                                                                                 |
| `verify <a> <b>`                                          | Compares two files and prints their sizes and SHA-256 digests.                                                                                                |

Notes:

- Video input and output other than Y4M and GIF need `ffmpeg` on `PATH`. PNG frames, animated GIF and Y4M work without it. MP4 output is encoded with libx264, WebM with
  libvpx-vp9.
- `decode` looks for up to four QR codes per image, and stops as soon as the file is assembled.
- `decode` never overwrites: if the target name exists and `--force` is not given, it writes `name (1).ext`, `name (2).ext`, and so on. The name comes from
  the transfer and has been sanitised.
- `render` to a PNG directory writes `frame-00000.png`, `frame-00001.png`, ... It refuses to write into a directory that already holds rendered frames
  unless `--force` is given.

### Transmission options (encode, render, simulate)

| Flag                                  | Default               | Meaning                                                                                                               |
| ------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `--profile <compat\|balanced\|fast>`  | `balanced`            | Preset for QR version, error correction, encoding and frame rate                                                      |
| `--qr-version <1-40>`                 | from profile          | QR version                                                                                                            |
| `--ecc <L\|M\|Q\|H>`                  | from profile          | QR error-correction level                                                                                             |
| `--encoding <binary\|base45>`         | from profile (binary) | Frame encoding                                                                                                        |
| `--fps <n>`                           | from profile          | Display frame rate (1-60); used for video output and time estimates                                                   |
| `--transport <rlf\|lt\|seq>`          | `rlf`                 | Erasure code                                                                                                          |
| `--block <n>`                         | 1024                  | Maximum source symbols per block                                                                                      |
| `--compression <auto\|none\|deflate>` | `auto`                | Compression mode                                                                                                      |
| `--password <text>`                   | none                  | Encrypt with AES-256-GCM. Also used by `decode` to decrypt. `PHOTON_PASSWORD` is the environment-variable alternative |
| `--manifest-interval <n>`             | 23                    | One manifest every n frames                                                                                           |
| `--session <hex>`                     | random                | Fixed session id, 1 to 8 hexadecimal digits, for reproducible output                                                  |
| `--frames <n>`                        | one pass plus 30%     | Frames to emit. For `inspect`: how many packets of a stream to show (default 12)                                      |
| `--scale <px>`                        | 4                     | Pixels per QR module when rendering, and display scale in optical simulation                                          |
| `--canvas <WxH>`                      | none                  | Video output only: centre the code on a white canvas of this size                                                     |

The symbol size is not set directly: it is the frame capacity for the chosen QR version, error-correction level and encoding, minus 16.

The password can also be supplied in the `PHOTON_PASSWORD` environment variable; `--password` takes precedence when both are set. A password given on the command line is visible to other users of the machine in the process list and may be saved in shell history, so prefer the environment variable.

### Simulation options

| Flag                         | Default | Meaning                                                                                      |
| ---------------------------- | ------- | -------------------------------------------------------------------------------------------- |
| `--size <bytes>`             | 102400  | Size of the random test file when no file is given                                           |
| `--loss <0-1>`               | 0.2     | Loss rate (transport simulation)                                                             |
| `--burst <frames>`           | 0       | Mean burst length; values above 1 select the burst loss model                                |
| `--trials <n>`               | 20      | Number of trials                                                                             |
| `--seed <n>`                 | 1       | Random seed                                                                                  |
| `--budget <x>`               | 3       | Transmission budget as a multiple of one pass (transport) or of the time allowance (optical) |
| `--optical`                  | off     | Simulate the camera path with real QR encoding and decoding                                  |
| `--lt-decoder <gauss\|peel>` | `gauss` | Decoder for the LT transport (also accepted by `decode`)                                     |

The optical simulation uses a fixed camera model (1280x720 at 30 fps, slight rotation and perspective, mild blur, noise and JPEG artefacts). It is a
simulation and says so in its output.

### General options

| Flag           | Meaning                                                              |
| -------------- | -------------------------------------------------------------------- |
| `-o`, `--out`  | Output file or directory                                             |
| `--json`       | Print one JSON document on stdout instead of the human-readable line |
| `--force`      | Overwrite an existing output file                                    |
| `--smoke`      | `benchmark` only: run the short configuration                        |
| `-h`, `--help` | Print help                                                           |

### Exit codes

| Code | Meaning                                                                                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Success                                                                                                                                                           |
| 1    | Runtime error (including an integrity failure in `decode`); for `verify`, the files differ                                                                        |
| 2    | `decode`: the input did not contain enough packets, no file written. `simulate` (transport): at least one trial failed                                            |
| 3    | `decode`: wrong password, no file written                                                                                                                         |
| 64   | Usage error: unknown command or option, invalid option value, missing argument, missing file, output exists without `--force`, encrypted input without a password |

`benchmark` exits with the status of the benchmark runner.

### JSON output

With `--json` each command prints a single JSON document. On an error it prints `{ "success": false, "error": "<message>" }` on stdout and sets the exit
code as above.

| Command                   | Fields                                                                                                                                                                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `encode`                  | `sessionId`, `transport`, `qr`, `encoding`, `fps`, `originalBytes`, `transferBytes`, `compressed`, `compression`, `encrypted`, `symbolSize`, `sourceSymbols`, `blocks`, `frames`, `framesForOnePass`, `secondsAtFps`, `prepareMs`, `output` |
| `render`                  | The `encode` fields plus `format` (`png`, `gif`, `y4m`, `mp4`, `webm`), `pixels`, `renderMs`, `framesPerSecondRendered`                                                                                                                     |
| `decode` (success)        | `success: true`, `verified: true`, `output`, `bytes`, `sha256`, `ms`, `images`, `decodedImages`, `packets`, `rejectedBy`, `symbols`, `blocks`                                                                                               |
| `decode` (incomplete)     | `success: false`, `state`, and the same statistics                                                                                                                                                                                          |
| `decode` (wrong password) | `success: false`, `error: "wrong-password"`, and the same statistics                                                                                                                                                                        |
| `inspect`                 | One packet: the field dump. A stream: `{ count, packets: [...] }`                                                                                                                                                                           |
| `simulate`                | `kind: "transport-simulation"` with `fileBytes`, `transport`, `symbolSize`, `loss`, `budgetPasses`, `trials`, `successes`, `successRate`, `framesPerSourceSymbol` (`median`, `p90`), `receptionOverhead` (`median`, `p90`), `results`       |
| `simulate --optical`      | `kind: "optical-simulation"`, `note`, `fileBytes`, `qr`, `fps`, `trials`, `successes`, `goodputBytesPerSecond` (`median`, `p10`, `p90`), `decodeRate`, `results`                                                                            |
| `verify`                  | `identical`, `a: { bytes, sha256 }`, `b: { bytes, sha256 }`                                                                                                                                                                                 |

### Examples

```sh
# File -> packets -> file, no optics
npm run photon -- encode notes.txt -o notes.potp
npm run photon -- decode notes.potp -o out/
npm run photon -- verify notes.txt out/notes.txt

# File -> QR frames -> file, through the real QR encoder and decoder
npm run photon -- render notes.txt -o frames/ --profile compat --password "s3cret phrase"
PHOTON_PASSWORD="s3cret phrase" npm run photon -- scan frames/ -o out/

# A video usable as a browser's fake camera
npm run photon -- render notes.txt -o camera.y4m --canvas 1280x720 --scale 5

# Look at packets
npm run photon -- inspect notes.potp --frames 3

# 50 simulated transfers at 30% burst loss
npm run photon -- simulate --transport rlf --loss 0.3 --burst 8 --trials 50 --json
```

## The .potp packet stream file

`encode` writes, and `decode` and `inspect` read, a simple container of packets. It is defined in `cli/src/io.ts`.

| Part   | Bytes | Content                                                |
| ------ | ----- | ------------------------------------------------------ |
| Magic  | 7     | ASCII `POTPS1` followed by a line feed (`0x0A`)        |
| Record | 2     | Packet length, unsigned 16-bit big-endian              |
|        | n     | The packet, exactly as it would be placed in a QR code |
| ...    |       | Records repeat until the end of the file               |

There is no trailer, index or checksum; each packet carries its own CRC-32C. Packets appear in schedule order (frame 0, 1, 2, ...). A reader fails with
"truncated packet stream" if a record's length runs past the end of the file. A file is recognised as a stream by its magic, not by its extension.

## Platform integration

No native iOS, Android or desktop application exists in this repository. This section describes what a port would need.

A receiver has three parts:

1. **Camera frames in.** Deliver frames as RGBA (or luma) pixel buffers. Apply backpressure: decode the newest frame only when the decoder is idle and drop
   the rest. Fixed focus and exposure, where the platform allows them, help.
2. **QR decode.** Any decoder that returns the raw bytes of a byte-mode QR symbol will do. A decoder that returns only text can be used with the `base45`
   frame encoding: strip the leading `:` and Base45-decode the rest. Returning corner positions allows region-of-interest tracking.
3. **Protocol.** Feed each decoded payload to a `Receiver`, call `unlock` if the transfer is encrypted, then `finalize`, and write the returned bytes under
   the returned (already sanitised) name. Never open the file automatically.

A sender needs: file bytes in, `createSender`, a timer at the profile's frame rate, a QR encoder, and a display surface that draws each module as a whole
number of physical pixels, black on white, with a four-module quiet zone, at high brightness.

There are two ways to get the protocol part:

- **Embed the TypeScript core.** `@photon/core` needs only typed arrays, WebCrypto, `TextEncoder`/`TextDecoder` and `performance.now()`. Any JavaScript
  runtime that provides those can run it unmodified (for example inside a web view, which is what the PWA already does). `@photon/qr` additionally needs
  WebAssembly for decoding; a native port would normally replace it with a platform or native ZXing-C++ decoder.
- **Reimplement from the specification.** The format is small: two packet types, CRC-32C, a block plan, three symbol-generation rules driven by an integer
  PRNG, DEFLATE, PBKDF2-HMAC-SHA256 and AES-256-GCM. Follow `docs/protocol/` and check the result against `test-vectors/vectors.json`, which contains PRNG
  outputs, coefficient vectors, CRC values, capacity values, complete packet sequences for all three transports, and invalid packets with the error each must
  produce. `node scripts/gen-test-vectors.ts` regenerates that file from this implementation.

Points that an independent implementation must get exactly right:

- The PRNG (`fmix32`, `symbolSeed`, `streamWord`) and the derivation of RLF coefficient bits and LT neighbour sets, including the LT degree distribution,
  which uses floating-point arithmetic.
- The block plan (`makePlan`): block sizes differ by at most one symbol, larger blocks first.
- The associated data for AES-GCM: the manifest header bytes as produced by `manifestAad`, and the two fixed nonces (`...01` for metadata, `...02` for the
  payload).
- Password normalisation: NFKC before UTF-8 encoding.
- Receiver limits and validation: treat every field as hostile and check sizes before allocating.

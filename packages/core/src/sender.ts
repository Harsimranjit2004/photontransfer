/**
 * Sender pipeline: file -> (compress) -> (encrypt) -> manifest + source blocks ->
 * an endless, deterministic packet schedule. `frame(n)` is a pure function of the
 * frame index, so pausing, resuming and seeking need no extra state.
 */
import { ltNeighbors, rlfCoefficients, wordsFor, xorWords } from "./codes.ts";
import { chooseCompression } from "./compress.ts";
import { aesGcmEncrypt, deriveKey, NONCE_META, NONCE_PAYLOAD, randomBytes, randomU32, sha256 } from "./crypto.ts";
import { fitName, sanitizeFilename, sanitizeMime } from "./filename.ts";
import {
  DEFAULT_MANIFEST_INTERVAL,
  COMPRESSION_DEFLATE,
  COMPRESSION_NONE,
  DATA_OVERHEAD,
  DEFAULT_KDF_ITERATIONS,
  FLAG_BUNDLE,
  FLAG_COMPRESSED,
  FLAG_ENCRYPTED,
  GCM_TAG_LEN,
  KDF_PBKDF2_SHA256,
  MAX_KDF_ITERATIONS,
  MAX_NAME_BYTES,
  MIN_KDF_ITERATIONS,
  SALT_LEN,
} from "./limits.ts";
import { encodeDataPacket, encodeManifest, encodeMeta, manifestAad, type KdfParams, type Manifest, type TransportName } from "./packet.ts";
import { makePlan, type BlockPlan } from "./plan.ts";
import { fmix32 } from "./prng.ts";

export interface SenderOptions {
  name: string;
  mime?: string;
  transport?: TransportName;
  /** Bytes of payload per data packet (T). */
  symbolSize: number;
  /** Maximum source symbols per block (K_max). */
  maxBlockSymbols?: number;
  compression?: "auto" | "none" | "deflate";
  password?: string;
  kdfIterations?: number;
  /** One manifest is sent every this many frames (>= 2). */
  manifestInterval?: number;
  /** Fixed session id for reproducible output; random when omitted. */
  sessionId?: number;
  /** Fixed salt for reproducible test vectors only. Never reuse a salt with the same password: the AES-GCM nonces are fixed, so key reuse breaks confidentiality. */
  salt?: Uint8Array;
  /** Largest packet the optical frame can carry; the manifest is made to fit. Defaults to symbolSize + 16. */
  maxPacketBytes?: number;
  /** Marks the payload as a ZIP bundle of several files (informational). */
  bundle?: boolean;
}

export interface SenderStats {
  originalLength: number;
  transferLength: number;
  compressed: boolean;
  deflatedSize: number;
  compressionReason: string;
  encrypted: boolean;
  hashMs: number;
  compressMs: number;
  encryptMs: number;
  prepareMs: number;
}

export interface Frame {
  index: number;
  kind: "manifest" | "source" | "repair";
  block: number;
  esi: number;
  bytes: Uint8Array;
}

export class Sender {
  readonly manifest: Manifest;
  readonly manifestPacket: Uint8Array;
  readonly plan: BlockPlan;
  readonly stats: SenderStats;
  readonly transport: TransportName;
  readonly sessionId: number;
  readonly manifestInterval: number;
  private readonly Wt: number;
  private readonly source: Uint32Array;
  private readonly tmp: Uint32Array;
  private coefTmp: Uint32Array = new Uint32Array(0);

  /** Use `createSender`. */
  constructor(manifest: Manifest, manifestPacket: Uint8Array, payload: Uint8Array, stats: SenderStats, manifestInterval: number) {
    this.manifest = manifest;
    this.manifestPacket = manifestPacket;
    this.stats = stats;
    this.transport = manifest.transport;
    this.sessionId = manifest.sessionId;
    this.manifestInterval = manifestInterval;
    this.plan = makePlan(manifest.transferLength, manifest.symbolSize, manifest.maxBlockSymbols);
    const T = manifest.symbolSize;
    this.Wt = wordsFor(T * 8);
    // Each symbol starts on a 32-bit boundary so repair symbols are word-wise XORs.
    this.source = new Uint32Array(this.plan.totalSymbols * this.Wt);
    const view = new Uint8Array(this.source.buffer);
    for (let i = 0; i < this.plan.totalSymbols; i++) {
      view.set(payload.subarray(i * T, Math.min(payload.length, (i + 1) * T)), i * this.Wt * 4);
    }
    this.tmp = new Uint32Array(this.Wt);
  }

  /** Packet size of every data frame. */
  get packetBytes(): number {
    return this.manifest.symbolSize + DATA_OVERHEAD;
  }

  /** Encoding symbol (block, esi) as a serialized DATA packet. */
  dataPacket(block: number, esi: number): Uint8Array {
    const K = this.plan.blockK[block]!;
    if (K === undefined || block >= this.plan.blockCount) throw new RangeError("block out of range");
    const T = this.manifest.symbolSize;
    const base = this.plan.blockStart[block]! * this.Wt;
    let words: Uint32Array;
    let off: number;
    if (esi < K) {
      words = this.source;
      off = base + esi * this.Wt;
    } else {
      if (this.transport === "seq") throw new RangeError("sequential transport has no repair symbols");
      const t = this.tmp;
      t.fill(0);
      if (this.transport === "rlf") {
        const Wk = wordsFor(K);
        if (this.coefTmp.length !== Wk) this.coefTmp = new Uint32Array(Wk);
        const c = rlfCoefficients(this.sessionId, block, esi, K, this.coefTmp);
        for (let w = 0; w < Wk; w++) {
          let bits = c[w]!;
          while (bits !== 0) {
            const low = bits & -bits;
            xorWords(t, 0, this.source, base + (w * 32 + (31 - Math.clz32(low))) * this.Wt, this.Wt);
            bits = (bits ^ low) >>> 0;
          }
        }
      } else {
        for (const j of ltNeighbors(this.sessionId, block, esi, K)) xorWords(t, 0, this.source, base + j * this.Wt, this.Wt);
      }
      words = t;
      off = 0;
    }
    return encodeDataPacket(this.sessionId, block, esi, new Uint8Array(words.buffer, words.byteOffset + off * 4, T));
  }

  /** Number of frames after which a loss-free receiver present from frame 0 holds every source symbol. */
  get framesForOnePass(): number {
    const n = this.plan.totalSymbols;
    if (n === 0) return 1;
    return n + Math.ceil(n / (this.manifestInterval - 1));
  }

  /** The n-th frame of the endless schedule (n >= 0). */
  frame(n: number): Frame {
    const total = this.plan.totalSymbols;
    if (total === 0 || n % this.manifestInterval === 0) {
      return { index: n, kind: "manifest", block: 0, esi: 0, bytes: this.manifestPacket };
    }
    const d = n - Math.floor(n / this.manifestInterval) - 1;
    const Z = this.plan.blockCount;
    let block: number;
    let esi: number;
    if (this.transport === "seq" || d < total) {
      const g = d % total;
      block = this.blockOf(g);
      esi = g - this.plan.blockStart[block]!;
    } else {
      // Repair rounds: each round sends one new repair symbol for every block. The starting
      // block rotates pseudo-randomly per round so that a periodic capture pattern cannot
      // starve one block (see DEFAULT_MANIFEST_INTERVAL for the same concern).
      const r = d - total;
      const round = Math.floor(r / Z);
      block = ((r % Z) + (fmix32(round) % Z)) % Z;
      esi = this.plan.blockK[block]! + round;
    }
    const K = this.plan.blockK[block]!;
    return { index: n, kind: esi < K ? "source" : "repair", block, esi, bytes: this.dataPacket(block, esi) };
  }

  private blockOf(globalSymbol: number): number {
    let lo = 0;
    let hi = this.plan.blockCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.plan.blockStart[mid]! <= globalSymbol) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

export class SenderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SenderConfigError";
  }
}

export async function createSender(file: Uint8Array, opts: SenderOptions): Promise<Sender> {
  const t0 = performance.now();
  const transport = opts.transport ?? "rlf";
  const symbolSize = opts.symbolSize;
  const maxBlockSymbols = opts.maxBlockSymbols ?? 1024;
  const manifestInterval = opts.manifestInterval ?? DEFAULT_MANIFEST_INTERVAL;
  if (!Number.isInteger(manifestInterval) || manifestInterval < 2) {
    throw new SenderConfigError("manifestInterval must be an integer >= 2");
  }
  const maxPacketBytes = opts.maxPacketBytes ?? symbolSize + DATA_OVERHEAD;
  if (symbolSize + DATA_OVERHEAD > maxPacketBytes) {
    throw new SenderConfigError("symbol size does not fit in the optical frame");
  }

  const th = performance.now();
  const digest = await sha256(file);
  const hashMs = performance.now() - th;

  const comp = chooseCompression(file, opts.compression ?? "auto");
  let payload = comp.data;
  let flags = (comp.compressed ? FLAG_COMPRESSED : 0) | (opts.bundle ? FLAG_BUNDLE : 0);

  const sessionId = opts.sessionId ?? randomU32();
  const encrypted = opts.password !== undefined && opts.password.length > 0;
  let kdf: KdfParams | undefined;
  if (encrypted) {
    const iterations = opts.kdfIterations ?? DEFAULT_KDF_ITERATIONS;
    // Reject out-of-range cost before deriving: the manifest encoder would reject it
    // anyway, but only after PBKDF2 has already run for the requested iterations.
    if (!Number.isInteger(iterations) || iterations < MIN_KDF_ITERATIONS || iterations > MAX_KDF_ITERATIONS) {
      throw new SenderConfigError(`kdfIterations must be an integer between ${MIN_KDF_ITERATIONS} and ${MAX_KDF_ITERATIONS}`);
    }
    flags |= FLAG_ENCRYPTED;
    kdf = {
      kdf: KDF_PBKDF2_SHA256,
      iterations,
      salt: opts.salt ?? randomBytes(SALT_LEN),
    };
  }
  const headerFields = {
    sessionId,
    flags,
    transport,
    compression: comp.compressed ? COMPRESSION_DEFLATE : COMPRESSION_NONE,
    symbolSize,
    maxBlockSymbols,
    transferLength: payload.length + (encrypted ? GCM_TAG_LEN : 0),
    kdf,
  };
  const aad = manifestAad(headerFields);

  // Shorten the advertised name until the whole manifest fits in one optical frame.
  const fixed = aad.length + 2 + 40 + (encrypted ? GCM_TAG_LEN : 0) + 4;
  const mime = sanitizeMime(opts.mime ?? "application/octet-stream");
  const room = maxPacketBytes - fixed - mime.length;
  if (room < 8) throw new SenderConfigError("optical frame too small to carry the session manifest");
  const name = fitName(sanitizeFilename(opts.name), Math.min(MAX_NAME_BYTES, room));
  let metaBytes = encodeMeta({ originalLength: file.length, sha256: digest, name, mime });

  let encryptMs = 0;
  if (encrypted) {
    const te = performance.now();
    const key = await deriveKey(opts.password!, kdf!.salt, kdf!.iterations);
    metaBytes = await aesGcmEncrypt(key, NONCE_META, metaBytes, aad);
    payload = await aesGcmEncrypt(key, NONCE_PAYLOAD, payload, aad);
    encryptMs = performance.now() - te;
  }

  const manifest: Manifest = { version: 1, ...headerFields, metaBytes, extensions: [] };
  let manifestPacket: Uint8Array;
  try {
    manifestPacket = encodeManifest(manifest);
  } catch (e) {
    throw new SenderConfigError((e as Error).message);
  }
  const stats: SenderStats = {
    originalLength: file.length,
    transferLength: payload.length,
    compressed: comp.compressed,
    deflatedSize: comp.deflatedSize,
    compressionReason: comp.reason,
    encrypted,
    hashMs,
    compressMs: comp.ms,
    encryptMs,
    prepareMs: 0,
  };
  const sender = new Sender(manifest, manifestPacket, payload, stats, manifestInterval);
  stats.prepareMs = performance.now() - t0;
  return sender;
}

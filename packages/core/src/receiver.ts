/**
 * Receiver pipeline: untrusted packets -> session tracking -> block decoders ->
 * reassembly -> (decrypt) -> (inflate) -> SHA-256 verification.
 * A file is only ever returned after its digest has been verified.
 */
import { bytesEqual } from "./bytes.ts";
import { ltCoefficients, ltNeighbors, rlfCoefficients } from "./codes.ts";
import { inflateExact } from "./compress.ts";
import { aesGcmDecrypt, AuthenticationError, deriveKey, NONCE_META, NONCE_PAYLOAD, sha256 } from "./crypto.ts";
import { GaussBlockDecoder, PeelBlockDecoder, SeqBlockDecoder, type BlockDecoder } from "./decoders.ts";
import { sanitizeFilename, sanitizeMime } from "./filename.ts";
import { DEFAULT_LIMITS, FLAG_COMPRESSED, FLAG_ENCRYPTED, GCM_TAG_LEN, type ReceiverLimits } from "./limits.ts";
import { decodeMeta, manifestAad, PacketError, parsePacket, type FileMeta, type Manifest, type PacketErrorCode } from "./packet.ts";
import { makePlan, type BlockPlan } from "./plan.ts";

export type PushStatus =
  | "manifest" // first valid manifest of the active session
  | "manifest-repeat"
  | "useful"
  | "redundant" // valid but linearly dependent / not needed
  | "duplicate" // same encoding symbol seen before
  | "buffered" // held until the session's manifest arrives
  | "foreign" // belongs to a session other than the active one
  | "rejected";

export interface PushResult {
  status: PushStatus;
  /** Present when status is "rejected". */
  reason?: PacketErrorCode | "conflict" | "bad-length" | "bad-block" | "bad-esi" | "over-limit" | "overflow";
  message?: string;
}

export type ReceiverState =
  | "idle"
  | "buffering" // data seen, manifest not yet
  | "receiving"
  | "assembled" // every block decoded; awaiting finalize() (and password if encrypted)
  | "verified"
  | "failed";

export interface ReceiverStatus {
  state: ReceiverState;
  sessionId: number | null;
  transport: string | null;
  encrypted: boolean;
  /** True when a password is required and has not been accepted yet. */
  locked: boolean;
  compressed: boolean;
  /** File description; null until known (and until unlocked for encrypted transfers). */
  file: { name: string; mime: string; size: number } | null;
  transferLength: number;
  symbolSize: number;
  totalSymbols: number;
  /** Independent symbols held across all blocks; reaches totalSymbols at completion. */
  symbolsRecovered: number;
  blocksTotal: number;
  blocksDone: number;
  packets: {
    valid: number;
    useful: number;
    redundant: number;
    duplicate: number;
    manifests: number;
    buffered: number;
    foreign: number;
    rejected: number;
  };
  rejectedBy: Record<string, number>;
  otherSessions: number;
  error: string | null;
  firstPacketAt: number | null;
  completedAt: number | null;
}

export interface ReceivedFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
  sha256: Uint8Array;
  verified: true;
  timings: { assembleMs: number; decryptMs: number; inflateMs: number; hashMs: number };
}

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

export interface ReceiverOptions {
  limits?: Partial<ReceiverLimits>;
  /** Decoder for the LT transport: maximum-likelihood ("gauss", default) or belief propagation ("peel"). */
  ltDecoder?: "gauss" | "peel";
  /** Only accept this session id (used to pin a receiver to one transmission). */
  sessionId?: number;
}

interface Pending {
  packets: Uint8Array[];
  bytes: number;
}

export class Receiver {
  private readonly limits: ReceiverLimits;
  private readonly ltDecoder: "gauss" | "peel";
  private readonly pinned: number | undefined;
  private manifest: Manifest | null = null;
  private manifestRaw: Uint8Array | null = null;
  private plan: BlockPlan | null = null;
  private decoders: Array<BlockDecoder | null> = [];
  private blockProgress: Uint32Array = new Uint32Array(0);
  private blocksDone = 0;
  private recovered = 0;
  private meta: FileMeta | null = null;
  private key: CryptoKey | null = null;
  private state: ReceiverState = "idle";
  private error: string | null = null;
  private pending = new Map<number, Pending>();
  private others = new Set<number>();
  private counts = { valid: 0, useful: 0, redundant: 0, duplicate: 0, manifests: 0, buffered: 0, foreign: 0, rejected: 0 };
  private rejectedBy: Record<string, number> = {};
  private firstPacketAt: number | null = null;
  private completedAt: number | null = null;
  private result: ReceivedFile | null = null;

  constructor(opts: ReceiverOptions = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    this.ltDecoder = opts.ltDecoder ?? "gauss";
    this.pinned = opts.sessionId;
  }

  private reject(reason: NonNullable<PushResult["reason"]>, message: string): PushResult {
    this.counts.rejected++;
    this.rejectedBy[reason] = (this.rejectedBy[reason] ?? 0) + 1;
    return { status: "rejected", reason, message };
  }

  /** Feed one decoded optical frame. Never throws on malformed input. */
  push(raw: Uint8Array, now: number = performance.now()): PushResult {
    let parsed;
    try {
      parsed = parsePacket(raw);
    } catch (e) {
      if (e instanceof PacketError) return this.reject(e.code, e.message);
      return this.reject("malformed", (e as Error).message);
    }
    this.counts.valid++;
    if (this.firstPacketAt === null) this.firstPacketAt = now;
    const sessionId = parsed.type === "data" ? parsed.data.sessionId : parsed.manifest.sessionId;

    if ((this.pinned !== undefined && sessionId !== this.pinned) || (this.manifest && sessionId !== this.manifest.sessionId)) {
      this.counts.foreign++;
      if (this.others.size < 64) this.others.add(sessionId);
      return { status: "foreign" };
    }

    if (parsed.type === "manifest") {
      if (this.manifest) {
        if (!bytesEqual(this.manifestRaw!, raw)) {
          return this.reject("conflict", "a different manifest reuses the active session id");
        }
        this.counts.manifests++;
        return { status: "manifest-repeat" };
      }
      return this.adopt(parsed.manifest, raw, now);
    }

    if (!this.manifest) {
      let p = this.pending.get(sessionId);
      if (!p) {
        if (this.pending.size >= this.limits.maxSessions) {
          this.counts.foreign++;
          return { status: "foreign" };
        }
        p = { packets: [], bytes: 0 };
        this.pending.set(sessionId, p);
      }
      if (p.packets.length >= this.limits.maxPendingPackets || p.bytes + raw.length > this.limits.maxPendingBytes) {
        return this.reject("overflow", "pre-manifest buffer is full");
      }
      p.packets.push(raw.slice());
      p.bytes += raw.length;
      this.counts.buffered++;
      if (this.state === "idle") this.state = "buffering";
      return { status: "buffered" };
    }
    return this.acceptData(parsed.data.block, parsed.data.esi, parsed.data.payload, now);
  }

  private adopt(m: Manifest, raw: Uint8Array, now: number): PushResult {
    if (m.transferLength > this.limits.maxTransferBytes) {
      return this.reject("over-limit", `transfer of ${m.transferLength} bytes exceeds the receiver limit`);
    }
    const encrypted = (m.flags & FLAG_ENCRYPTED) !== 0;
    let meta: FileMeta | null = null;
    if (!encrypted) {
      try {
        meta = decodeMeta(m.metaBytes);
      } catch (e) {
        return this.reject("malformed", (e as Error).message);
      }
      const bad = this.checkMeta(m, meta);
      if (bad) return this.reject(bad.startsWith("declared") ? "malformed" : "over-limit", bad);
    }
    // Working memory the decoders would need, from the manifest alone. A hostile manifest can
    // describe thousands of maximum-size blocks of one-byte symbols; refuse it before allocating.
    const plan = makePlan(m.transferLength, m.symbolSize, m.maxBlockSymbols);
    const symbolBytes = Math.ceil(m.symbolSize / 4) * 4;
    let need = 0;
    for (let b = 0; b < plan.blockCount; b++) {
      const K = plan.blockK[b]!;
      need += K * (symbolBytes + Math.ceil(K / 32) * 4 + 8);
    }
    const ceiling = this.limits.maxDecoderBytes ?? Math.max(32 * 1024 * 1024, 4 * this.limits.maxTransferBytes);
    if (need > ceiling) {
      return this.reject("over-limit", `decoding this transfer would need about ${Math.ceil(need / 2 ** 20)} MiB of working memory, above the receiver limit`);
    }
    this.manifest = m;
    this.manifestRaw = raw.slice();
    this.meta = meta;
    this.plan = plan;
    this.decoders = new Array(this.plan.blockCount).fill(null);
    this.blockProgress = new Uint32Array(this.plan.blockCount);
    this.counts.manifests++;
    this.state = "receiving";
    for (const id of this.pending.keys()) if (id !== m.sessionId && this.others.size < 64) this.others.add(id);
    const held = this.pending.get(m.sessionId);
    this.pending.clear();
    this.checkComplete(now);
    if (held) {
      this.counts.buffered -= held.packets.length;
      for (const pkt of held.packets) {
        try {
          const p = parsePacket(pkt);
          if (p.type === "data") this.acceptData(p.data.block, p.data.esi, p.data.payload, now);
        } catch {
          /* already validated once; ignore */
        }
      }
    }
    return { status: "manifest" };
  }

  private checkMeta(m: Manifest, meta: FileMeta): string | null {
    if (meta.originalLength > this.limits.maxFileBytes) return "file exceeds the receiver size limit";
    if (!(m.flags & FLAG_COMPRESSED)) {
      const expect = m.transferLength - (m.flags & FLAG_ENCRYPTED ? GCM_TAG_LEN : 0);
      if (meta.originalLength !== expect) return "declared file size does not match the transfer length";
    }
    return null;
  }

  private acceptData(block: number, esi: number, payload: Uint8Array, now: number): PushResult {
    const m = this.manifest!;
    const plan = this.plan!;
    if (payload.length !== m.symbolSize) return this.reject("bad-length", "payload length differs from the session symbol size");
    if (block >= plan.blockCount) return this.reject("bad-block", "source block number out of range");
    const K = plan.blockK[block]!;
    if (m.transport === "seq" && esi >= K) return this.reject("bad-esi", "symbol id out of range for sequential transport");
    if (this.state !== "receiving") {
      this.counts.redundant++;
      return { status: "redundant" };
    }
    let dec = this.decoders[block];
    if (!dec) {
      dec = this.makeDecoder(block, K);
      this.decoders[block] = dec;
    }
    if (dec.done) {
      this.counts.redundant++;
      return { status: "redundant" };
    }
    const r = dec.add(esi, payload);
    this.counts[r]++;
    const prog = dec.progress();
    this.recovered += prog - this.blockProgress[block]!;
    this.blockProgress[block] = prog;
    if (dec.done) {
      this.blocksDone++;
      this.checkComplete(now);
    }
    return { status: r };
  }

  private makeDecoder(block: number, K: number): BlockDecoder {
    const m = this.manifest!;
    const T = m.symbolSize;
    const sid = m.sessionId;
    if (m.transport === "seq") return new SeqBlockDecoder(K, T);
    if (m.transport === "rlf") return new GaussBlockDecoder(K, T, (esi, k, out) => rlfCoefficients(sid, block, esi, k, out));
    if (this.ltDecoder === "peel") return new PeelBlockDecoder(K, T, (esi, k) => ltNeighbors(sid, block, esi, k));
    return new GaussBlockDecoder(K, T, (esi, k, out) => ltCoefficients(sid, block, esi, k, out));
  }

  private checkComplete(now: number): void {
    if (this.state === "receiving" && this.blocksDone === this.plan!.blockCount) {
      this.state = "assembled";
      this.completedAt = now;
    }
  }

  /** True when every block is decoded and finalize() can run. */
  get assembled(): boolean {
    return this.state === "assembled";
  }

  /**
   * Supply the password of an encrypted transfer. Resolves false when it is wrong.
   * Can be called as soon as the manifest has been seen, before the transfer completes.
   */
  async unlock(password: string): Promise<boolean> {
    const m = this.manifest;
    if (!m || !m.kdf) throw new Error("no encrypted session to unlock");
    const key = await deriveKey(password, m.kdf.salt, m.kdf.iterations);
    let meta: FileMeta;
    try {
      meta = decodeMeta(await aesGcmDecrypt(key, NONCE_META, m.metaBytes, manifestAad(m)));
    } catch (e) {
      if (e instanceof AuthenticationError) return false;
      // The tag verified, so the sender really produced metadata this receiver cannot read.
      const msg = `unreadable file metadata: ${(e as Error).message}`;
      this.fail(msg);
      throw new IntegrityError(msg);
    }
    const bad = this.checkMeta(m, meta);
    if (bad) {
      this.fail(bad);
      throw new IntegrityError(bad);
    }
    this.key = key;
    this.meta = meta;
    return true;
  }

  private fail(message: string): void {
    this.state = "failed";
    this.error = message;
    this.decoders = [];
  }

  /** Reassemble, decrypt, decompress and verify. Throws IntegrityError rather than return bad data. */
  async finalize(): Promise<ReceivedFile> {
    if (this.result) return this.result;
    if (this.state !== "assembled") throw new Error(`cannot finalize in state "${this.state}"`);
    const m = this.manifest!;
    const plan = this.plan!;
    const encrypted = (m.flags & FLAG_ENCRYPTED) !== 0;
    if (encrypted && !this.key) throw new Error("password required");
    const meta = this.meta!;
    try {
      const t0 = performance.now();
      let data = new Uint8Array(m.transferLength);
      const T = m.symbolSize;
      for (let b = 0; b < plan.blockCount; b++) {
        const dec = this.decoders[b]!;
        for (let i = 0; i < plan.blockK[b]!; i++) {
          const off = (plan.blockStart[b]! + i) * T;
          dec.copySymbol(i, data, off, Math.min(T, m.transferLength - off));
        }
      }
      const t1 = performance.now();
      if (encrypted) {
        try {
          data = (await aesGcmDecrypt(this.key!, NONCE_PAYLOAD, data, manifestAad(m))) as Uint8Array<ArrayBuffer>;
        } catch {
          throw new IntegrityError("decryption failed: the received data is corrupt or was tampered with");
        }
      }
      const t2 = performance.now();
      if (m.flags & FLAG_COMPRESSED) {
        try {
          data = inflateExact(data, meta.originalLength) as Uint8Array<ArrayBuffer>;
        } catch (e) {
          throw new IntegrityError((e as Error).message);
        }
      } else if (data.length !== meta.originalLength) {
        throw new IntegrityError("reconstructed size does not match the declared file size");
      }
      const t3 = performance.now();
      const digest = await sha256(data);
      if (!bytesEqual(digest, meta.sha256)) throw new IntegrityError("SHA-256 mismatch: the reconstructed file is corrupt");
      const t4 = performance.now();
      this.result = {
        name: sanitizeFilename(meta.name),
        mime: sanitizeMime(meta.mime),
        bytes: data,
        sha256: digest,
        verified: true,
        timings: { assembleMs: t1 - t0, decryptMs: t2 - t1, inflateMs: t3 - t2, hashMs: t4 - t3 },
      };
      this.state = "verified";
      this.decoders = [];
      return this.result;
    } catch (e) {
      this.fail((e as Error).message);
      throw e;
    }
  }

  get status(): ReceiverStatus {
    const m = this.manifest;
    const encrypted = !!m && (m.flags & FLAG_ENCRYPTED) !== 0;
    return {
      state: this.state,
      sessionId: m ? m.sessionId : null,
      transport: m ? m.transport : null,
      encrypted,
      locked: encrypted && !this.key,
      compressed: !!m && (m.flags & FLAG_COMPRESSED) !== 0,
      file: this.meta ? { name: sanitizeFilename(this.meta.name), mime: sanitizeMime(this.meta.mime), size: this.meta.originalLength } : null,
      transferLength: m ? m.transferLength : 0,
      symbolSize: m ? m.symbolSize : 0,
      totalSymbols: this.plan ? this.plan.totalSymbols : 0,
      symbolsRecovered: this.recovered,
      blocksTotal: this.plan ? this.plan.blockCount : 0,
      blocksDone: this.blocksDone,
      packets: { ...this.counts },
      rejectedBy: { ...this.rejectedBy },
      otherSessions: this.others.size,
      error: this.error,
      firstPacketAt: this.firstPacketAt,
      completedAt: this.completedAt,
    };
  }
}

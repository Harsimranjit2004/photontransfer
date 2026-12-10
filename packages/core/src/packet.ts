/**
 * POTP v1 packet serialization. See docs/protocol/PACKET_FORMAT.md.
 * Parsing treats every input as hostile: all lengths are checked before use
 * and nothing is allocated based on an unvalidated field.
 */
import { concatBytes, readU16, readU32, readU48, utf8, utf8Decode, writeU16, writeU32, writeU48 } from "./bytes.ts";
import { crc32c } from "./crc32c.ts";
import {
  COMMON_HEADER_LEN,
  COMPRESSION_DEFLATE,
  COMPRESSION_NONE,
  CRC_LEN,
  DATA_HEADER_LEN,
  DATA_OVERHEAD,
  FLAG_COMPRESSED,
  FLAG_ENCRYPTED,
  GCM_TAG_LEN,
  KDF_PBKDF2_SHA256,
  KNOWN_FLAGS,
  MAGIC,
  MAX_BLOCK_SYMBOLS,
  MAX_BLOCKS,
  MAX_KDF_ITERATIONS,
  MAX_MANIFEST_BYTES,
  MAX_MIME_BYTES,
  MAX_NAME_BYTES,
  MAX_SYMBOL_SIZE,
  MAX_TRANSFER_LENGTH,
  MIN_KDF_ITERATIONS,
  PACKET_TYPE_DATA,
  PACKET_TYPE_MANIFEST,
  PROTOCOL_VERSION,
  SALT_LEN,
  TRANSPORT_LT,
  TRANSPORT_RLF,
  TRANSPORT_SEQ,
} from "./limits.ts";

export type PacketErrorCode = "too-short" | "bad-magic" | "unsupported-version" | "unknown-type" | "bad-crc" | "malformed" | "limit";

export class PacketError extends Error {
  readonly code: PacketErrorCode;
  constructor(code: PacketErrorCode, message: string) {
    super(message);
    this.name = "PacketError";
    this.code = code;
  }
}

export type TransportName = "seq" | "rlf" | "lt";
export const TRANSPORT_IDS: Record<TransportName, number> = { seq: TRANSPORT_SEQ, rlf: TRANSPORT_RLF, lt: TRANSPORT_LT };
export const TRANSPORT_NAMES: Record<number, TransportName> = { 0: "seq", 1: "rlf", 2: "lt" };

/** File description. Sent in the clear, or AES-GCM encrypted when a password is set. */
export interface FileMeta {
  originalLength: number;
  sha256: Uint8Array;
  name: string;
  mime: string;
}

export interface KdfParams {
  kdf: number;
  iterations: number;
  salt: Uint8Array;
}

export interface Extension {
  type: number;
  value: Uint8Array;
}

export interface Manifest {
  version: number;
  sessionId: number;
  flags: number;
  transport: TransportName;
  compression: number;
  symbolSize: number;
  maxBlockSymbols: number;
  transferLength: number;
  kdf?: KdfParams;
  /** Serialized FileMeta: plaintext, or ciphertext||tag when FLAG_ENCRYPTED is set. */
  metaBytes: Uint8Array;
  extensions: Extension[];
}

export interface DataPacket {
  version: number;
  sessionId: number;
  block: number;
  esi: number;
  /** View into the packet buffer; copy before retaining. */
  payload: Uint8Array;
}

export type ParsedPacket = { type: "manifest"; manifest: Manifest; raw: Uint8Array } | { type: "data"; data: DataPacket; raw: Uint8Array };

function header(type: number, sessionId: number, out: Uint8Array): void {
  out[0] = MAGIC;
  out[1] = (PROTOCOL_VERSION << 4) | type;
  writeU32(out, 2, sessionId);
}

function seal(body: Uint8Array): Uint8Array {
  writeU32(body, body.length - CRC_LEN, crc32c(body, 0, body.length - CRC_LEN));
  return body;
}

export function encodeDataPacket(sessionId: number, block: number, esi: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(DATA_OVERHEAD + payload.length);
  header(PACKET_TYPE_DATA, sessionId, out);
  writeU16(out, 6, block);
  writeU32(out, 8, esi);
  out.set(payload, DATA_HEADER_LEN);
  return seal(out);
}

export function encodeMeta(meta: FileMeta): Uint8Array {
  const name = utf8(meta.name);
  const mime = utf8(meta.mime);
  if (name.length > MAX_NAME_BYTES) throw new PacketError("limit", "file name too long for manifest");
  if (mime.length > MAX_MIME_BYTES) throw new PacketError("limit", "MIME type too long for manifest");
  if (meta.sha256.length !== 32) throw new PacketError("malformed", "SHA-256 digest must be 32 bytes");
  const out = new Uint8Array(6 + 32 + 1 + name.length + 1 + mime.length);
  writeU48(out, 0, meta.originalLength);
  out.set(meta.sha256, 6);
  out[38] = name.length;
  out.set(name, 39);
  out[39 + name.length] = mime.length;
  out.set(mime, 40 + name.length);
  return out;
}

export function decodeMeta(b: Uint8Array): FileMeta {
  if (b.length < 40) throw new PacketError("malformed", "file metadata too short");
  const originalLength = readU48(b, 0);
  const sha = b.slice(6, 38);
  const nameLen = b[38]!;
  if (nameLen > MAX_NAME_BYTES || 39 + nameLen + 1 > b.length) throw new PacketError("malformed", "bad file name length");
  const mimeLen = b[39 + nameLen]!;
  if (mimeLen > MAX_MIME_BYTES || 40 + nameLen + mimeLen !== b.length) {
    throw new PacketError("malformed", "bad MIME type length");
  }
  let name: string;
  let mime: string;
  try {
    name = utf8Decode(b.subarray(39, 39 + nameLen));
    mime = utf8Decode(b.subarray(40 + nameLen));
  } catch {
    throw new PacketError("malformed", "file metadata is not valid UTF-8");
  }
  return { originalLength, sha256: sha, name, mime };
}

/** Bytes of the manifest that precede the metadata length field; used as AEAD associated data. */
export function manifestAad(m: Omit<Manifest, "metaBytes" | "extensions" | "version">): Uint8Array {
  const out = new Uint8Array(19 + (m.kdf ? 5 + SALT_LEN : 0));
  header(PACKET_TYPE_MANIFEST, m.sessionId, out);
  out[6] = m.flags;
  out[7] = TRANSPORT_IDS[m.transport];
  out[8] = m.compression;
  writeU16(out, 9, m.symbolSize);
  writeU16(out, 11, m.maxBlockSymbols);
  writeU48(out, 13, m.transferLength);
  if (m.kdf) {
    out[19] = m.kdf.kdf;
    writeU32(out, 20, m.kdf.iterations);
    out.set(m.kdf.salt, 24);
  }
  return out;
}

export function encodeManifest(m: Omit<Manifest, "version">): Uint8Array {
  validateManifestFields(m);
  const head = manifestAad(m);
  let extLen = 0;
  for (const e of m.extensions) {
    if (e.type < 0 || e.type > 255 || e.value.length > 255) throw new PacketError("limit", "invalid extension");
    extLen += 2 + e.value.length;
  }
  const tail = new Uint8Array(2 + m.metaBytes.length + extLen + CRC_LEN);
  writeU16(tail, 0, m.metaBytes.length);
  tail.set(m.metaBytes, 2);
  let o = 2 + m.metaBytes.length;
  for (const e of m.extensions) {
    tail[o++] = e.type;
    tail[o++] = e.value.length;
    tail.set(e.value, o);
    o += e.value.length;
  }
  return seal(concatBytes([head, tail]));
}

function validateManifestFields(m: Omit<Manifest, "version">): void {
  const bad = (msg: string): never => {
    throw new PacketError("malformed", msg);
  };
  if ((m.flags & ~KNOWN_FLAGS) !== 0) bad("unknown flag bits set");
  if (!(m.transport in TRANSPORT_IDS)) bad("unknown transport");
  if (m.compression !== COMPRESSION_NONE && m.compression !== COMPRESSION_DEFLATE) bad("unknown compression");
  if (!!(m.flags & FLAG_COMPRESSED) !== (m.compression !== COMPRESSION_NONE)) bad("compression flag mismatch");
  if (!Number.isInteger(m.symbolSize) || m.symbolSize < 1 || m.symbolSize > MAX_SYMBOL_SIZE) bad("symbol size out of range");
  if (!Number.isInteger(m.maxBlockSymbols) || m.maxBlockSymbols < 1 || m.maxBlockSymbols > MAX_BLOCK_SYMBOLS) {
    bad("block size out of range");
  }
  if (!Number.isInteger(m.transferLength) || m.transferLength < 0 || m.transferLength > MAX_TRANSFER_LENGTH) {
    bad("transfer length out of range");
  }
  const symbols = Math.ceil(m.transferLength / m.symbolSize);
  if (Math.ceil(symbols / m.maxBlockSymbols) > MAX_BLOCKS) bad("too many source blocks");
  const encrypted = (m.flags & FLAG_ENCRYPTED) !== 0;
  if (encrypted !== (m.kdf !== undefined)) bad("encryption flag does not match key-derivation parameters");
  if (m.kdf) {
    if (m.kdf.kdf !== KDF_PBKDF2_SHA256) bad("unknown key-derivation function");
    if (m.kdf.iterations < MIN_KDF_ITERATIONS || m.kdf.iterations > MAX_KDF_ITERATIONS) bad("KDF iterations out of range");
    if (m.kdf.salt.length !== SALT_LEN) bad("bad salt length");
    if (m.transferLength < GCM_TAG_LEN) bad("encrypted payload shorter than its authentication tag");
  }
  const minMeta = 40 + (encrypted ? GCM_TAG_LEN : 0);
  const maxMeta = 40 + MAX_NAME_BYTES + MAX_MIME_BYTES + (encrypted ? GCM_TAG_LEN : 0);
  if (m.metaBytes.length < minMeta || m.metaBytes.length > maxMeta) bad("metadata length out of range");
}

/** Extension types with the high bit set are critical: unknown ones invalidate the manifest. */
export const EXT_CRITICAL = 0x80;

export function parsePacket(raw: Uint8Array): ParsedPacket {
  if (raw.length < COMMON_HEADER_LEN + CRC_LEN) throw new PacketError("too-short", "packet shorter than minimum");
  if (raw[0] !== MAGIC) throw new PacketError("bad-magic", "not a POTP packet");
  const version = raw[1]! >>> 4;
  const type = raw[1]! & 0x0f;
  if (version !== PROTOCOL_VERSION) {
    throw new PacketError("unsupported-version", `protocol version ${version} is not supported`);
  }
  const stored = readU32(raw, raw.length - CRC_LEN);
  if (stored !== crc32c(raw, 0, raw.length - CRC_LEN)) throw new PacketError("bad-crc", "packet checksum mismatch");
  const sessionId = readU32(raw, 2);
  const end = raw.length - CRC_LEN;

  if (type === PACKET_TYPE_DATA) {
    if (raw.length < DATA_OVERHEAD + 1) throw new PacketError("too-short", "data packet has no payload");
    if (raw.length > DATA_OVERHEAD + MAX_SYMBOL_SIZE) throw new PacketError("limit", "data packet too large");
    return {
      type: "data",
      raw,
      data: {
        version,
        sessionId,
        block: readU16(raw, 6),
        esi: readU32(raw, 8),
        payload: raw.subarray(DATA_HEADER_LEN, end),
      },
    };
  }

  if (type === PACKET_TYPE_MANIFEST) {
    if (end < 19 + 2) throw new PacketError("too-short", "manifest truncated");
    if (raw.length > MAX_MANIFEST_BYTES) throw new PacketError("limit", "manifest packet too large");
    const flags = raw[6]!;
    const transport = TRANSPORT_NAMES[raw[7]!];
    if (transport === undefined) throw new PacketError("malformed", "unknown transport");
    let o = 19;
    let kdf: KdfParams | undefined;
    if (flags & FLAG_ENCRYPTED) {
      if (end < o + 5 + SALT_LEN + 2) throw new PacketError("too-short", "manifest truncated");
      kdf = { kdf: raw[o]!, iterations: readU32(raw, o + 1), salt: raw.slice(o + 5, o + 5 + SALT_LEN) };
      o += 5 + SALT_LEN;
    }
    const metaLen = readU16(raw, o);
    o += 2;
    if (o + metaLen > end) throw new PacketError("malformed", "metadata overruns packet");
    const metaBytes = raw.slice(o, o + metaLen);
    o += metaLen;
    const extensions: Extension[] = [];
    while (o < end) {
      if (o + 2 > end) throw new PacketError("malformed", "truncated extension");
      const t = raw[o]!;
      const len = raw[o + 1]!;
      if (o + 2 + len > end) throw new PacketError("malformed", "extension overruns packet");
      if (t & EXT_CRITICAL) throw new PacketError("malformed", `unsupported critical extension ${t}`);
      extensions.push({ type: t, value: raw.slice(o + 2, o + 2 + len) });
      o += 2 + len;
    }
    const manifest: Manifest = {
      version,
      sessionId,
      flags,
      transport,
      compression: raw[8]!,
      symbolSize: readU16(raw, 9),
      maxBlockSymbols: readU16(raw, 11),
      transferLength: readU48(raw, 13),
      kdf,
      metaBytes,
      extensions,
    };
    validateManifestFields(manifest);
    return { type: "manifest", manifest, raw };
  }

  throw new PacketError("unknown-type", `packet type ${type} is not defined in protocol version ${version}`);
}

/** Human-readable field dump for `photon inspect` and the lab's packet inspector. */
export function describePacket(raw: Uint8Array): Record<string, unknown> {
  const base: Record<string, unknown> = { bytes: raw.length };
  if (raw.length >= 2) {
    base.magic = "0x" + raw[0]!.toString(16);
    base.version = raw[1]! >>> 4;
    base.typeCode = raw[1]! & 0x0f;
  }
  try {
    const p = parsePacket(raw);
    base.valid = true;
    base.crc32c =
      "0x" +
      readU32(raw, raw.length - 4)
        .toString(16)
        .padStart(8, "0");
    if (p.type === "data") {
      return { ...base, type: "DATA", sessionId: hex32(p.data.sessionId), block: p.data.block, esi: p.data.esi, payloadLength: p.data.payload.length };
    }
    const m = p.manifest;
    const out: Record<string, unknown> = {
      ...base,
      type: "MANIFEST",
      sessionId: hex32(m.sessionId),
      flags: flagNames(m.flags),
      transport: m.transport,
      compression: m.compression === COMPRESSION_DEFLATE ? "deflate" : "none",
      symbolSize: m.symbolSize,
      maxBlockSymbols: m.maxBlockSymbols,
      transferLength: m.transferLength,
      extensions: m.extensions.length,
    };
    if (m.kdf) out.kdf = { name: "PBKDF2-HMAC-SHA256", iterations: m.kdf.iterations };
    if (!(m.flags & FLAG_ENCRYPTED)) {
      const meta = decodeMeta(m.metaBytes);
      out.file = { name: meta.name, mime: meta.mime, originalLength: meta.originalLength };
    } else {
      out.file = "(encrypted)";
    }
    return out;
  } catch (e) {
    return { ...base, valid: false, error: e instanceof PacketError ? e.code : "error", message: (e as Error).message };
  }
}

export function hex32(v: number): string {
  return v.toString(16).padStart(8, "0");
}

export function flagNames(flags: number): string[] {
  const out: string[] = [];
  if (flags & FLAG_COMPRESSED) out.push("compressed");
  if (flags & FLAG_ENCRYPTED) out.push("encrypted");
  if (flags & 0x04) out.push("bundle");
  return out;
}

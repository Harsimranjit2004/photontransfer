/** Protocol constants and receiver-side resource limits. */

export const MAGIC = 0x50; // 'P'
export const PROTOCOL_VERSION = 1;

export const PACKET_TYPE_MANIFEST = 0;
export const PACKET_TYPE_DATA = 1;

export const COMMON_HEADER_LEN = 6;
export const DATA_HEADER_LEN = 12;
export const CRC_LEN = 4;
/** Total bytes a DATA packet adds around its payload. */
export const DATA_OVERHEAD = DATA_HEADER_LEN + CRC_LEN;

export const FLAG_COMPRESSED = 0x01;
export const FLAG_ENCRYPTED = 0x02;
export const FLAG_BUNDLE = 0x04;
export const KNOWN_FLAGS = FLAG_COMPRESSED | FLAG_ENCRYPTED | FLAG_BUNDLE;

export const TRANSPORT_SEQ = 0;
export const TRANSPORT_RLF = 1;
export const TRANSPORT_LT = 2;

export const COMPRESSION_NONE = 0;
export const COMPRESSION_DEFLATE = 1;

export const KDF_PBKDF2_SHA256 = 1;
export const SALT_LEN = 16;
export const GCM_TAG_LEN = 16;

export const MAX_NAME_BYTES = 120;
export const MAX_MIME_BYTES = 60;
export const MAX_SYMBOL_SIZE = 4096;
export const MAX_BLOCK_SYMBOLS = 8192;
export const MAX_BLOCKS = 65535;
export const MAX_TRANSFER_LENGTH = 2 ** 40; // hard protocol ceiling (1 TiB)
export const MIN_KDF_ITERATIONS = 100_000;
export const MAX_KDF_ITERATIONS = 10_000_000;
export const DEFAULT_KDF_ITERATIONS = 600_000;

/**
 * Sender default: one manifest every this many frames. Prime on purpose. When the display
 * runs faster than the camera can sample cleanly, the frames that are captured intact follow
 * a short repeating pattern (period 2 to 6 for common rate ratios); a composite interval such
 * as 24 can put every manifest on a frame the camera never sees whole.
 */
export const DEFAULT_MANIFEST_INTERVAL = 23;

/** Limits a receiver enforces before allocating anything. All are configurable. */
export interface ReceiverLimits {
  /** Largest transfer payload (post compression/encryption) accepted. */
  maxTransferBytes: number;
  /** Largest reconstructed file accepted (also the decompression ceiling). */
  maxFileBytes: number;
  /** Packets buffered per session before its manifest has been seen. */
  maxPendingPackets: number;
  /** Bytes buffered per session before its manifest has been seen. */
  maxPendingBytes: number;
  /** Distinct sessions tracked at once. */
  maxSessions: number;
  /**
   * Ceiling on the working memory the block decoders may need for a session (symbol storage
   * plus elimination matrices), computed from the manifest before anything is allocated.
   * When omitted it defaults to four times `maxTransferBytes`, with a floor of 32 MiB.
   */
  maxDecoderBytes?: number;
}

/** Largest MANIFEST packet a receiver accepts (the same ceiling as a DATA packet). */
export const MAX_MANIFEST_BYTES = 4096 + 16;

export const DEFAULT_LIMITS: ReceiverLimits = {
  maxTransferBytes: 64 * 1024 * 1024,
  maxFileBytes: 256 * 1024 * 1024,
  maxPendingPackets: 4096,
  maxPendingBytes: 8 * 1024 * 1024,
  maxSessions: 4,
};

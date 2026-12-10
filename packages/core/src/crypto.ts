/**
 * Cryptography for POTP. Only standard primitives via the WebCrypto API
 * (available in browsers, Web Workers and Node.js): SHA-256, PBKDF2-HMAC-SHA256
 * and AES-256-GCM. No custom primitives.
 */
import { GCM_TAG_LEN } from "./limits.ts";

const subtle = (): SubtleCrypto => {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c?.subtle) throw new Error("WebCrypto is unavailable (a secure context is required)");
  return c.subtle;
};

type Buf = Uint8Array<ArrayBuffer>;
const buf = (b: Uint8Array): Buf => b as Buf;

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest("SHA-256", buf(data)));
}

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function randomU32(): number {
  const b = randomBytes(4);
  return ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
}

/** Fixed nonces are safe because every session derives a fresh key from a random salt. */
export const NONCE_META = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
export const NONCE_PAYLOAD = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2]);

export async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await subtle().importKey(
    "raw",
    buf(new TextEncoder().encode(password.normalize("NFKC"))),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function aesGcmEncrypt(
  key: CryptoKey,
  nonce: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  return new Uint8Array(
    await subtle().encrypt(
      { name: "AES-GCM", iv: buf(nonce), additionalData: buf(aad), tagLength: GCM_TAG_LEN * 8 },
      key,
      buf(plaintext),
    ),
  );
}

export class AuthenticationError extends Error {
  constructor(message = "authentication failed") {
    super(message);
    this.name = "AuthenticationError";
  }
}

/** Decrypt and authenticate. Throws AuthenticationError on any mismatch. */
export async function aesGcmDecrypt(
  key: CryptoKey,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (ciphertext.length < GCM_TAG_LEN) throw new AuthenticationError();
  try {
    return new Uint8Array(
      await subtle().decrypt(
        { name: "AES-GCM", iv: buf(nonce), additionalData: buf(aad), tagLength: GCM_TAG_LEN * 8 },
        key,
        buf(ciphertext),
      ),
    );
  } catch {
    throw new AuthenticationError();
  }
}

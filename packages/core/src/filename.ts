import { utf8 } from "./bytes.ts";
import { MAX_NAME_BYTES } from "./limits.ts";

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
export const FALLBACK_NAME = "photon-file.bin";

/** Truncate a string so its UTF-8 encoding is at most `maxBytes`, never splitting a code point. */
export function truncateUtf8(s: string, maxBytes: number): string {
  let out = "";
  let n = 0;
  for (const ch of s) {
    const len = utf8(ch).length;
    if (n + len > maxBytes) break;
    out += ch;
    n += len;
  }
  return out;
}

/** Shorten a file name to `maxBytes` of UTF-8 while keeping its extension where possible. */
export function fitName(name: string, maxBytes: number): string {
  if (utf8(name).length <= maxBytes) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
  const extBytes = utf8(ext).length;
  if (extBytes >= maxBytes) return truncateUtf8(name, maxBytes);
  return truncateUtf8(name.slice(0, name.length - ext.length), maxBytes - extBytes) + ext;
}

/**
 * Make an untrusted file name safe to hand to a save dialog or write to disk:
 * no directories, no control characters, no leading dots, no Windows device names.
 */
export function sanitizeFilename(input: string, maxBytes = MAX_NAME_BYTES): string {
  let s = input.normalize("NFC");
  // Keep only the last path component, whatever separator style was used.
  s = s.split(/[\\/]/).pop() ?? "";
  // Control characters, bidi overrides and characters illegal on common filesystems.
  s = s.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, "");
  s = s.replace(/[<>:"|?*]/g, "_");
  s = s.replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  if (RESERVED.test(s)) s = "_" + s;
  s = fitName(s, maxBytes).replace(/[.\s]+$/, "");
  return s.length > 0 ? s : FALLBACK_NAME;
}

/** Conservative MIME type check; anything unusual becomes application/octet-stream. */
export function sanitizeMime(input: string): string {
  return /^[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,40}\/[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,40}$/.test(input)
    ? input.toLowerCase()
    : "application/octet-stream";
}

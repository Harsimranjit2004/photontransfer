/** POTP packet -> QR module matrix. */
import qrcode from "qrcode-generator";
import { base45Encode } from "./base45.ts";
import { packetCapacity, versionFor, type Ecc, type FrameEncoding } from "./capacity.ts";

/** First character of a Base45-framed packet. Binary frames start with the POTP magic byte instead. */
export const BASE45_MARKER = ":";

export interface QrMatrix {
  /** Modules per side. */
  size: number;
  version: number;
  /** Row-major, 1 = dark. */
  modules: Uint8Array;
}

export interface FrameOptions {
  ecc: Ecc;
  /** Fixed QR version 1-40, or 0 to pick the smallest that fits. */
  version: number;
  encoding: FrameEncoding;
}

export class FrameCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameCapacityError";
  }
}

export function encodeFrame(packet: Uint8Array, opts: FrameOptions): QrMatrix {
  let version = opts.version;
  if (version === 0) {
    const v = versionFor(packet.length, opts.ecc, opts.encoding);
    if (v === null) throw new FrameCapacityError(`a ${packet.length}-byte packet does not fit any QR version at level ${opts.ecc}`);
    version = v;
  } else if (packet.length > packetCapacity(version, opts.ecc, opts.encoding)) {
    throw new FrameCapacityError(`a ${packet.length}-byte packet does not fit QR version ${version}-${opts.ecc} (${opts.encoding})`);
  }
  const qr = qrcode(version as TypeNumber, opts.ecc);
  if (opts.encoding === "binary") {
    // The library's Byte mode takes one char code per byte.
    let s = "";
    for (let i = 0; i < packet.length; i += 8192) s += String.fromCharCode(...packet.subarray(i, i + 8192));
    qr.addData(s, "Byte");
  } else {
    qr.addData(BASE45_MARKER + base45Encode(packet), "Alphanumeric");
  }
  qr.make();
  const size = qr.getModuleCount();
  const modules = new Uint8Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (qr.isDark(r, c)) modules[r * size + c] = 1;
  return { size, version, modules };
}

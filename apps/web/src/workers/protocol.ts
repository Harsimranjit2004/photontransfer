/** Message contracts between the UI thread and the two engine workers. */
import type { ReceiverStatus, TransportName } from "@photon/core";
import type { Ecc, FrameEncoding } from "@photon/qr";

export interface PrepareRequest {
  type: "prepare";
  files: Array<{ name: string; mime: string; bytes: ArrayBuffer }>;
  options: {
    transport: TransportName;
    version: number;
    ecc: Ecc;
    encoding: FrameEncoding;
    maxBlockSymbols: number;
    compression: "auto" | "none" | "deflate";
    manifestInterval: number;
    password?: string;
  };
}
export type SenderRequest = PrepareRequest | { type: "frames"; from: number; count: number } | { type: "dispose" };

export interface SenderInfo {
  sessionId: string;
  name: string;
  bundle: boolean;
  transport: TransportName;
  originalBytes: number;
  transferBytes: number;
  compressed: boolean;
  compressionReason: string;
  deflatedBytes: number;
  encrypted: boolean;
  symbolSize: number;
  sourceSymbols: number;
  blocks: number;
  framesForOnePass: number;
  modules: number;
  prepareMs: number;
  compressMs: number;
  encryptMs: number;
}
export interface FrameMsg {
  index: number;
  kind: "manifest" | "source" | "repair";
  size: number;
  modules: Uint8Array;
}
export type SenderResponse =
  | { type: "ready"; info: SenderInfo }
  | { type: "frames"; frames: FrameMsg[]; encodeMs: number }
  | { type: "error"; message: string };

export type ReceiverRequest =
  | { type: "init"; wasmUrl: string; maxTransferBytes: number; maxFileBytes: number; effort: "fast" | "thorough" }
  | { type: "bitmap"; bitmap: ImageBitmap; t: number }
  | { type: "pixels"; data: ArrayBuffer; width: number; height: number; t: number }
  | { type: "unlock"; password: string }
  | { type: "finalize" }
  | { type: "reset" };

export interface ScanResult {
  type: "scan";
  found: number;
  /** Corner points in source-frame pixel coordinates, when a symbol was located. */
  corners: Array<{ x: number; y: number }> | null;
  decodeMs: number;
  usedRoi: boolean;
  status: ReceiverStatus;
  frameWidth: number;
  frameHeight: number;
  qr: string | null;
}
export type ReceiverResponse =
  | { type: "ready" }
  | ScanResult
  | { type: "unlock"; ok: boolean; status: ReceiverStatus; error?: string }
  | { type: "file"; name: string; mime: string; bytes: ArrayBuffer; sha256: string; timings: Record<string, number>; status: ReceiverStatus }
  | { type: "error"; message: string; status?: ReceiverStatus };

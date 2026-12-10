/**
 * Deterministic test dataset covering the file categories the product must carry.
 * Everything is synthesised here (no third-party content), so it can be redistributed.
 *
 *   node scripts/gen-test-data.ts        writes the small samples into test-data/
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { Rng } from "@photon/core";

export interface Sample {
  name: string;
  category: string;
  bytes: Uint8Array;
  /** False for samples read from the local machine, which are measured but never copied into the repository. */
  redistributable: boolean;
}

const WORDS =
  "the of and to in is that for it as was with be by on not he this are or his from at which but have an had they you were their one all we can her has there been if more when will would who so no out up into than them only its time some could these two may then do first any my now such like our over man me even most made after also did many before must through years where much your way well down should because each just those people how too little state good very make world still see own men work long here get both between life being under never day same another know while last might us great old year off come since against go came right used take three".split(
    " ",
  );

function prose(rng: Rng, bytes: number): string {
  let s = "";
  while (s.length < bytes) {
    const n = 6 + rng.int(14);
    const words = Array.from({ length: n }, () => WORDS[rng.int(WORDS.length)]!);
    words[0] = words[0]![0]!.toUpperCase() + words[0]!.slice(1);
    s += words.join(" ") + (rng.int(6) === 0 ? ".\n\n" : ". ");
  }
  return s.slice(0, bytes);
}

function picture(rng: Rng, w: number, h: number): Uint8Array {
  // A smooth scene with shapes and mild sensor-like noise: compresses like a photograph, not like noise.
  const rgba = new Uint8Array(w * h * 4);
  const blobs = Array.from({ length: 9 }, () => ({
    x: rng.float() * w,
    y: rng.float() * h,
    r: 20 + rng.float() * 90,
    c: [rng.int(256), rng.int(256), rng.int(256)],
  }));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = [40 + (150 * x) / w, 60 + (120 * y) / h, 180 - (100 * x) / w];
      for (const b of blobs) {
        const d = Math.hypot(x - b.x, y - b.y) / b.r;
        if (d < 1) c = c.map((v, i) => v * d * d + b.c[i]! * (1 - d * d));
      }
      const o = (y * w + x) * 4;
      for (let i = 0; i < 3; i++) rgba[o + i] = Math.max(0, Math.min(255, c[i]! + (rng.float() - 0.5) * 10));
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

function pdf(rng: Rng, pages: number): Uint8Array {
  // A small but valid PDF 1.4 with uncompressed text streams and a correct xref table.
  const objs: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (let p = 0; p < pages; p++) {
    const lines = prose(rng, 2600)
      .replace(/[()\\]/g, "")
      .split(/(?<=\. )/)
      .slice(0, 40);
    const stream = `BT /F1 11 Tf 50 780 Td 14 TL\n${lines.map((l) => `(${l.trim()}) Tj T*`).join("\n")}\nET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${5 + p * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(out);
}

function png(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const p = new PNG({ width: w, height: h });
  p.data = Buffer.from(rgba);
  return PNG.sync.write(p);
}

/** Looks for a small MP4 already on this machine. It is measured in place and never copied. */
function localMp4(): Uint8Array | null {
  const candidates = [
    process.env.PHOTON_MP4_SAMPLE,
    "/System/Library/PrivateFrameworks/SiriSetup.framework/Versions/A/Resources/Speak to Siri - 480 x 250 (Light).mp4",
  ];
  for (const c of candidates) if (c && existsSync(c)) return new Uint8Array(readFileSync(c));
  return null;
}

export function dataset(): Sample[] {
  const rng = new Rng(20260);
  const text = strToU8(prose(rng, 60_000));
  const json = strToU8(
    JSON.stringify(
      Array.from({ length: 400 }, (_, i) => ({
        id: i,
        sku: `PT-${rng.int(1e6)}`,
        name: prose(rng, 24).trim(),
        price: Number((rng.float() * 500).toFixed(2)),
        inStock: rng.int(2) === 1,
        tags: [WORDS[rng.int(50)], WORDS[rng.int(50)]],
      })),
      null,
      2,
    ),
  );
  const csv = strToU8(
    "timestamp,sensor,temperature_c,humidity_pct,status\n" +
      Array.from(
        { length: 1500 },
        (_, i) =>
          `2026-01-${String(1 + (i % 28)).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}:00:00Z,s${rng.int(12)},${(18 + rng.float() * 9).toFixed(2)},${(30 + rng.float() * 40).toFixed(1)},${rng.int(40) ? "ok" : "check"}`,
      ).join("\n") +
      "\n",
  );
  const rgba = picture(rng, 480, 320);
  const source = strToU8(readFileSync(join(import.meta.dirname, "..", "packages", "core", "src", "receiver.ts"), "utf8"));
  const random = rng.bytes(50_000);
  const samples: Sample[] = [
    { name: "notes.txt", category: "plain text", bytes: text, redistributable: true },
    { name: "catalogue.json", category: "JSON", bytes: json, redistributable: true },
    { name: "readings.csv", category: "CSV", bytes: csv, redistributable: true },
    { name: "report.pdf", category: "PDF (uncompressed streams)", bytes: pdf(rng, 6), redistributable: true },
    { name: "photo.jpg", category: "JPEG", bytes: new Uint8Array(jpeg.encode({ data: rgba, width: 480, height: 320 }, 82).data), redistributable: true },
    { name: "picture.png", category: "PNG", bytes: png(rgba, 480, 320), redistributable: true },
    {
      name: "archive.zip",
      category: "ZIP",
      bytes: zipSync({ "notes.txt": text, "random.bin": random.subarray(0, 20_000), "readings.csv": csv }),
      redistributable: true,
    },
    { name: "receiver.ts", category: "source code", bytes: source, redistributable: true },
    { name: "random.bin", category: "random (incompressible)", bytes: random, redistributable: true },
    { name: "zeros.bin", category: "highly compressible", bytes: new Uint8Array(200_000), redistributable: true },
    { name: "empty.dat", category: "empty file", bytes: new Uint8Array(0), redistributable: true },
    { name: "naïve résumé (final) 最終版 #2.txt", category: "unusual but valid name", bytes: strToU8(prose(rng, 3000)), redistributable: true },
  ];
  const mp4 = localMp4();
  if (mp4) samples.push({ name: "local-sample.mp4", category: "MP4 (local system file, not redistributed)", bytes: mp4, redistributable: false });
  return samples;
}

if (import.meta.main) {
  const dir = join(import.meta.dirname, "..", "test-data");
  mkdirSync(dir, { recursive: true });
  for (const s of dataset()) {
    if (!s.redistributable) continue;
    writeFileSync(join(dir, s.name), s.bytes);
    console.log(`${String(s.bytes.length).padStart(8)}  ${s.name}  (${s.category})`);
  }
}

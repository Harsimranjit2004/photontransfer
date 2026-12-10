/**
 * Generates the PhotonTransfer app icons from a single module grid, so the SVG and
 * PNG variants are always the same artwork. Run: node scripts/gen-icons.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";

// 9x9 mark: a QR finder pattern whose lower-right corner breaks into a beam of travelling modules.
const GRID = [
  "#######..",
  "#.....#..",
  "#.###.#..",
  "#.###.#.o",
  "#.###.#..",
  "#.....#o.",
  "#######..",
  "......o.o",
  "...o.o..o",
];
const INK = [20, 22, 26];
const PAPER = [244, 242, 236];
const BEAM = [240, 66, 28];
const out = join(import.meta.dirname, "../apps/web/public");

function png(size: number, padFraction: number): Buffer {
  const img = new PNG({ width: size, height: size });
  const pad = Math.round(size * padFraction);
  const cell = Math.floor((size - 2 * pad) / 9);
  const off = Math.floor((size - cell * 9) / 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = Math.floor((x - off) / cell);
      const gy = Math.floor((y - off) / cell);
      const ch = gx >= 0 && gx < 9 && gy >= 0 && gy < 9 ? GRID[gy]![gx]! : ".";
      const c = ch === "#" ? INK : ch === "o" ? BEAM : PAPER;
      const i = (y * size + x) * 4;
      img.data[i] = c[0]!;
      img.data[i + 1] = c[1]!;
      img.data[i + 2] = c[2]!;
      img.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(img);
}

let rects = "";
GRID.forEach((row, y) =>
  [...row].forEach((ch, x) => {
    if (ch !== ".") rects += `<rect x="${x + 1.5}" y="${y + 1.5}" width="1" height="1" fill="${ch === "#" ? "#14161a" : "#f0421c"}"/>`;
  }),
);
writeFileSync(join(out, "icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" shape-rendering="crispEdges"><rect width="12" height="12" fill="#f4f2ec"/>${rects}</svg>\n`);
writeFileSync(join(out, "icon-192.png"), png(192, 0.1));
writeFileSync(join(out, "icon-512.png"), png(512, 0.1));
writeFileSync(join(out, "icon-maskable-512.png"), png(512, 0.2));
console.log("icons written to", out);

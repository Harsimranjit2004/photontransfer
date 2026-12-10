/**
 * Renders Markdown documents to PDF with headless Chromium (the copy Playwright installs).
 * No external service is contacted; images are read from disk and inlined.
 *
 *   node scripts/build-report-pdf.ts                         builds artifacts/report/PhotonTransfer-Research-Report.pdf
 *   node scripts/build-report-pdf.ts <in.md> <out.pdf> [title]
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { marked } from "marked";

const root = join(import.meta.dirname, "..");
const input = resolve(process.argv[2] ?? join(root, "docs", "research", "RESEARCH_REPORT.md"));
const output = resolve(process.argv[3] ?? join(root, "artifacts", "report", "PhotonTransfer-Research-Report.pdf"));
const title = process.argv[4] ?? "PhotonTransfer: Engineering Research Report";

const MIME: Record<string, string> = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif" };
let html = await marked.parse(readFileSync(input, "utf8"), { gfm: true });
// Inline local images so the PDF is self-contained.
html = html.replace(/<img src="([^"]+)"/g, (m, src: string) => {
  if (/^(https?:|data:)/.test(src)) return m;
  const file = resolve(dirname(input), decodeURIComponent(src));
  if (!existsSync(file)) return m;
  return `<img src="data:${MIME[extname(file).toLowerCase()] ?? "application/octet-stream"};base64,${readFileSync(file).toString("base64")}"`;
});

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
  @page { size: A4; margin: 20mm 18mm 20mm 18mm; }
  body { font: 10.5pt/1.5 "Helvetica Neue", Helvetica, Arial, sans-serif; color: #111; }
  h1 { font-size: 22pt; line-height: 1.2; margin: 0 0 6pt; }
  h2 { font-size: 15pt; margin: 22pt 0 6pt; padding-top: 4pt; border-top: 1px solid #bbb; break-after: avoid; }
  h3 { font-size: 12pt; margin: 14pt 0 4pt; break-after: avoid; }
  h4 { font-size: 10.5pt; margin: 10pt 0 2pt; break-after: avoid; }
  p, li { orphans: 3; widows: 3; }
  table { border-collapse: collapse; width: 100%; margin: 8pt 0 12pt; font-size: 8.6pt; break-inside: auto; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { border: 0.5pt solid #999; padding: 3pt 5pt; text-align: left; vertical-align: top; }
  th { background: #eee; }
  code { font: 9pt Menlo, Consolas, monospace; background: #f2f2f2; padding: 0 2pt; overflow-wrap: anywhere; }
  pre { background: #f5f5f5; padding: 8pt; font-size: 8.5pt; white-space: pre-wrap; overflow-wrap: anywhere; break-inside: avoid; }
  pre code { background: none; padding: 0; }
  img { max-width: 100%; display: block; margin: 8pt auto; break-inside: avoid; }
  blockquote { margin: 8pt 0; padding: 4pt 10pt; border-left: 3pt solid #888; background: #f6f6f6; }
  a { color: #0b4f9e; text-decoration: none; }
</style></head><body>${html}</body></html>`;

mkdirSync(dirname(output), { recursive: true });
const browser = await chromium.launch();
try {
  const tab = await browser.newPage();
  await tab.setContent(page, { waitUntil: "load" });
  await tab.pdf({
    path: output,
    format: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: `<div style="width:100%;font:8pt Helvetica,Arial,sans-serif;color:#666;padding:0 18mm;display:flex;justify-content:space-between"><span>${title}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  });
} finally {
  await browser.close();
}
console.log(`wrote ${output}`);

/**
 * Builds the demonstration set in artifacts/demo by driving the command-line tool as a
 * user would: every sample file is rendered to an animated QR GIF, the GIF is scanned back
 * with the real QR decoder, and the result is compared with the original.
 *
 *   node scripts/gen-test-data.ts && node scripts/make-demo.ts
 *
 * Nothing here involves a physical camera: the GIF frames are decoded directly.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataset } from "./gen-test-data.ts";

const root = join(import.meta.dirname, "..");
const demo = join(root, "artifacts", "demo");
const photon = (...args: string[]): { status: number; json: Record<string, unknown> | null; text: string } => {
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(root, "cli", "src", "main.ts"), ...args, "--json"], {
    encoding: "utf8",
    maxBuffer: 256 << 20,
  });
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch {
    /* not JSON */
  }
  return { status: r.status ?? -1, json, text: r.stdout + r.stderr };
};
const sha = (p: string): string => createHash("sha256").update(readFileSync(p)).digest("hex");

for (const d of ["inputs", "outputs", "animations"]) {
  rmSync(join(demo, d), { recursive: true, force: true });
  mkdirSync(join(demo, d), { recursive: true });
}

const PASSWORD = "demo password 7";
const plans: Record<string, { profile: string; password?: string; keepGif?: boolean }> = {
  "report.pdf": { profile: "balanced", keepGif: true },
  "notes.txt": { profile: "compat", password: PASSWORD, keepGif: true },
  "photo.jpg": { profile: "fast", keepGif: true },
};
const rows: Array<Record<string, unknown>> = [];
for (const s of dataset().filter((x) => x.redistributable)) {
  const plan = plans[s.name] ?? { profile: "balanced" };
  const input = join(demo, "inputs", s.name);
  writeFileSync(input, s.bytes);
  const gif = join(demo, "animations", `${s.name}.${plan.profile}.gif`);
  const outDir = join(demo, "outputs");
  const pw = plan.password ? ["--password", plan.password] : [];
  const render = photon("render", input, "-o", gif, "--profile", plan.profile, ...pw);
  const scan = photon("scan", gif, "-o", outDir, ...pw);
  const output = join(
    outDir,
    String(scan.json?.savedAs ?? scan.json?.output ?? s.name)
      .split("/")
      .pop()!,
  );
  const ok = scan.status === 0 && existsSync(output) && sha(output) === sha(input);
  rows.push({
    file: s.name,
    category: s.category,
    bytes: s.bytes.length,
    profile: plan.profile,
    qr: render.json?.qr,
    encrypted: Boolean(plan.password),
    compressed: render.json?.compressed,
    frames_in_animation: render.json?.frames,
    animation_bytes: existsSync(gif) ? statSync(gif).size : 0,
    sha256_original: sha(input),
    sha256_reconstructed: existsSync(output) ? sha(output) : null,
    received_name: output.split("/").pop(),
    identical: ok,
  });
  if (!plan.keepGif) rmSync(gif, { force: true });
  console.log(`${ok ? "OK  " : "FAIL"} ${s.name} (${s.bytes.length} bytes, ${plan.profile}${plan.password ? ", encrypted" : ""})`);
}

// A wrong password must produce no file.
const enc = join(demo, "animations", "notes.txt.compat.gif");
const wrongDir = join(demo, "outputs-wrong-password");
rmSync(wrongDir, { recursive: true, force: true });
const wrong = photon("scan", enc, "-o", wrongDir, "--password", "not the password");
const wrongOk = wrong.status === 3 && !existsSync(join(wrongDir, "notes.txt"));
rmSync(wrongDir, { recursive: true, force: true });
console.log(`${wrongOk ? "OK  " : "FAIL"} wrong password is refused (exit ${wrong.status})`);

// Uncompressed video of one transfer, for feeding Chromium's fake camera by hand.
const y4m = join(demo, "animations", "report.pdf.balanced.720p.y4m");
photon("render", join(demo, "inputs", "report.pdf"), "-o", y4m, "--profile", "balanced", "--canvas", "1280x720", "--scale", "3");

const allOk = rows.every((r) => r.identical) && wrongOk;
writeFileSync(
  join(demo, "integrity.json"),
  JSON.stringify(
    {
      generated: new Date().toISOString(),
      method: "photon render -> animated GIF -> photon scan (real QR decoder) -> SHA-256 comparison; no physical camera",
      password_for_encrypted_sample: PASSWORD,
      wrong_password_refused: wrongOk,
      files: rows,
    },
    null,
    2,
  ) + "\n",
);
let md = `# Demonstration set and integrity results\n\nEvery file in \`inputs/\` was rendered to an animated QR code with \`photon render\`, read back with \`photon scan\` (the same ZXing-C++ decoder the web app uses) and compared with the original. No physical camera was involved.\n\n| File | Category | Bytes | Profile | QR | Encrypted | Frames | Identical | SHA-256 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n`;
for (const r of rows)
  md += `| ${r.file} | ${r.category} | ${r.bytes} | ${r.profile} | ${r.qr} | ${r.encrypted ? "yes" : "no"} | ${r.frames_in_animation} | ${r.identical ? "yes" : "NO"} | \`${String(r.sha256_original).slice(0, 16)}...\` |\n`;
md += `\nWrong password refused with no output written: ${wrongOk ? "yes" : "NO"}.\n\nThe encrypted sample's password is \`${PASSWORD}\`.\n\n## Trying the animations\n\n- Open any GIF in \`animations/\` full screen and point the PhotonTransfer receiver at it.\n- \`animations/report.pdf.balanced.720p.y4m\` (not kept in git) is an uncompressed video for Chromium's fake camera:\n  \`chromium --use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-video-capture=<path>\`.\n- GIF timing has 10 ms resolution, so the played frame rate is rounded.\n`;
writeFileSync(join(demo, "README.md"), md);
console.log(allOk ? "\nAll demonstration transfers verified." : "\nSOME DEMONSTRATION TRANSFERS FAILED");
process.exit(allOk ? 0 : 1);

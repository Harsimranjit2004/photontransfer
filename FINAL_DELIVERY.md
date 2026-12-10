# PhotonTransfer: Final Delivery Report

Version 0.1.0, 10 December 2026.

## 1. Executive summary

PhotonTransfer is a working offline optical file-transfer product: a sender shows a file
as animated QR codes, a receiver reads them with a camera and rebuilds the file byte for
byte, with no network between the devices. It is delivered as an installable offline web
application, a command-line tool, a documented protocol, simulators, a benchmark suite and
a research report.

Everything that can be verified in software has been: 192 unit, property and integration
tests, 25 browser tests including transfers through a virtual camera, about 47 million
fuzz iterations on the final code, and over 800 simulated optical transfers.

**What has not been done: no physical phone-and-screen test.** No camera hardware was
available. All optical performance figures are simulated and are expected to be optimistic.
`docs/PHYSICAL_ACCEPTANCE_TEST.md` is the procedure to close that gap. No native mobile or
desktop package was built.

## 2. Technology stack

| Layer               | Choice                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| Language and layout | TypeScript, one npm workspace, run directly by Node (type stripping), no build step outside the web app |
| Protocol engine     | `packages/core`, portable (WebCrypto only), shared by browser, CLI, simulators and tests                |
| QR                  | `qrcode-generator` to encode; ZXing-C++ through `zxing-wasm` to decode (returns raw bytes)              |
| Compression, crypto | `fflate` (DEFLATE); WebCrypto PBKDF2-HMAC-SHA256, AES-256-GCM, SHA-256                                  |
| Web app             | React 19, Vite 8, Web Workers, hand-written service worker, no backend                                  |
| Tests               | Vitest, fast-check, Playwright with axe-core, a custom fuzzer                                           |
| Tooling             | ESLint, Prettier, GitHub Actions workflow, licence allow-list check                                     |

Reasons and rejected alternatives: `docs/architecture/TECHNOLOGY_DECISIONS.md`.

## 3. Architecture

Sender: file, SHA-256, optional DEFLATE, optional AES-256-GCM, block plan, systematic
random linear fountain code, POTP packets with CRC-32C, QR frames, display schedule.
Receiver: camera frames (newest only), QR decode in a worker, packet validation, session
and resource limits, per-block Gaussian elimination, reassembly, decrypt, inflate, SHA-256
check, save. Diagrams and component boundaries: `docs/architecture/OVERVIEW.md`.

## 4. Implemented features

- **Protocol (POTP v1):** two packet types, 16-byte data overhead, repeated manifest for
  late join, three transports (sequential, LT, dense random linear fountain), multi-block
  files, compression and encryption flags, TLV extensions, golden vectors.
- **Web app:** home, send (drag and drop, multiple files as ZIP, profiles, advanced
  settings, password, pause/resume, full screen, live statistics), receive (camera
  selection, preview, progress, password entry, verification, save, recording import),
  completion summary, settings, help, light and dark themes, research lab (transport
  comparison, loss simulation, packet inspector, recovery visualisation, export).
- **PWA:** installable, precached, works offline after first load, reports cache state.
- **CLI (`photon`):** encode, render (PNG, GIF, Y4M; MP4/WebM with ffmpeg), decode/scan,
  inspect, simulate (transport and optical), benchmark, verify; JSON output.
- **Simulators:** packet channel (random, burst, periodic, duplicate, reorder, corrupt,
  late join, interruption) and optical (pose, rolling shutter, blur, noise, exposure,
  occlusion, JPEG) using the real QR encoder and decoder.
- **Security:** bounded receiver resources, filename sanitisation, decompression limits,
  authenticated encryption, no network use, threat model.

## 5. Research findings

Detail: `docs/research/RESEARCH_REPORT.md` (PDF in `artifacts/report/`).

1. A dense random linear fountain code beats the LT code used by most existing tools at
   the block sizes optical transfers have: one to two packets of overhead against about
   30%.
2. LT codes do badly specifically after a systematic pass (4% overhead from repair
   symbols alone, 30% after a systematic pass).
3. A fixed-period manifest can be hidden forever at common display-to-camera rate ratios.
   The simulation found this as a real stall; the default interval is now prime and repair
   scheduling is rotated.
4. Goodput peaks at a display rate of about two thirds of the camera rate, not one half.
5. Negative results: receiver preprocessing did not help; higher QR error-correction
   levels do not pay behind a fountain code; a grid of small codes carries less than one
   large code at equal area.
6. Rotation does not hurt decoding; clipping a corner of the code does.

## 6. Performance measurements

Machine: Apple M6, 12 cores, 24 GB, macOS 27.2, Node 26.13.1. Full tables:
`artifacts/benchmarks/SUMMARY.md`.

**Transport-only simulation (exact, no optics).** 100 KiB file, 30 seeds:

| Frame loss | Floor | Sequential | LT   | RLF (default) |
| ---------- | ----- | ---------- | ---- | ------------- |
| 0%         | 1.00  | 1.05       | 1.05 | 1.05          |
| 20%        | 1.25  | 3.29       | 1.67 | 1.33          |
| 50%        | 2.00  | 7.23       | 2.59 | 2.11          |

(Median frames sent per source symbol.) At 20% loss the default code completed 34/50
trials within 1.3 x K frames and 50/50 within 1.4 x K and 1.5 x K. Encode 39 to 73 MB/s,
decode 41 to 56 MB/s; 32 MiB verified with 314 MiB peak process memory.

**Software optical simulation (simulated camera, real QR encode and decode).**

| Profile          | Code, rate   | Goodput, steady capture |
| ---------------- | ------------ | ----------------------- |
| Compatibility    | 12-M, 8 fps  | 2.1 kB/s                |
| Balanced         | 22-L, 12 fps | 11.5 kB/s               |
| High performance | 32-L, 15 fps | 27.9 kB/s               |

These are optimistic. In a poor-capture tier the densest code that still completed was
version 18 at 720p and version 30 at 1080p.

**Virtual camera (Chromium, generated video as camera).** Functional verification only;
transfers complete and the saved bytes equal the original. No throughput is claimed.

**Physical devices.** Not measured.

## 7. Test results (final run, 10 December 2026)

| Check                                                               | Result                                                                                                                                           |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`                                                 | pass                                                                                                                                             |
| `npx eslint .`                                                      | 0 problems                                                                                                                                       |
| `npx prettier --check .`                                            | pass                                                                                                                                             |
| `npx vitest run`                                                    | 192 of 192 tests passed (11 files)                                                                                                               |
| `npm run build`                                                     | pass                                                                                                                                             |
| `npx playwright test`                                               | 25 of 25 passed (desktop, mobile, offline, accessibility, virtual camera, encrypted, loopback)                                                   |
| Demo recording (`PHOTON_DEMO=1 npx playwright test --project=demo`) | 2 of 2 passed                                                                                                                                    |
| `node tests/fuzz/run-fuzz.ts --seconds 120 --seed 20261211`         | about 47 million iterations over six targets on the final code, no failures (an earlier 300 s run of about 61 million iterations was also clean) |
| `node scripts/make-demo.ts`                                         | 12 of 12 sample files byte-identical through render, GIF, scan; wrong password refused                                                           |
| `node scripts/check-licenses.ts`                                    | 11 production dependencies, all on the allow-list                                                                                                |
| `npm run bench:smoke`                                               | completes                                                                                                                                        |

The GitHub Actions workflow in `.github/workflows/ci.yml` has not been run, because the
repository has not been pushed anywhere.

## 8. Acceptance criteria met

- Select any file, generate animated QR codes, decode real QR images, rebuild the file,
  verify by SHA-256, save: yes (browser tests and CLI demo).
- No network needed for a transfer; offline start after caching: yes (offline test).
- Duplicates, reordering, missing packets, late join, invalid packets, interruption,
  corruption never reported as success: yes (unit, property and simulation tests).
- Recovery at 20% random loss within a documented budget (1.5 frames per source symbol):
  50 of 50 trials.
- Real QR encode/decode round trips, simulated optical transfer, virtual-camera transfer:
  yes.
- Responsive layouts, camera permission handling, settings, accessibility checks
  (axe-core), user documentation: yes.
- Versioned protocol, architecture docs, reproducible benchmarks, licence documentation,
  setup instructions: yes.

## 9. Not completed, and why

| Item                                       | Reason                                                                                                                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Physical-device transfer and measurements  | No camera hardware in the environment; procedure provided                                                                                                         |
| Native Android/iOS apps, desktop packages  | Not built; the PWA is the delivered installable form. See the technology decisions for the reasoning                                                              |
| Browsers other than Chromium               | Not exercised automatically                                                                                                                                       |
| MP4 demo video from the CLI                | Needs `ffmpeg`, which is not installed; GIF, Y4M and WebM screen recordings are provided                                                                          |
| Head-to-head benchmark against other tools | They could not be driven through the same simulated camera without rewriting them; compared by design and by reimplementing their coding schemes (LT, repetition) |
| Mermaid diagrams in the PDF                | Rendered as source text in the PDF; they render as diagrams in the Markdown files                                                                                 |
| CI run                                     | Workflow written, never executed (nothing was published)                                                                                                          |

## 10. Security considerations

Threat model: `docs/security/THREAT_MODEL.md`. In brief: transfers without a password are
readable by any camera in view and can be substituted by a hostile screen; with a password
the file, its name and its size are protected by AES-256-GCM and tampering causes failure.
The receiver bounds transfer size, file size, buffered data, session count and decoder
memory before allocating, and never opens or executes received files. Known gaps: no
password-strength enforcement, PBKDF2 rather than a memory-hard KDF (WebCrypto has none),
CSP delivered by meta tag only.

## 11. Supported platforms

Chromium desktop is tested. Chrome on Android, Safari on iOS and Firefox are expected to
work (standard camera, WebAssembly and service-worker APIs) but are untested. Node 22.18
or newer for the CLI and tooling.

## 12. Running the product

```bash
npm install
```

```bash
npm run build
```

```bash
npm run preview
```

Then open <http://localhost:4173>. For a phone on the same network, which needs HTTPS for
camera access:

```bash
npm run serve:https
```

It prints an `https://<your-ip>:8443` address; accept the self-signed certificate warning
on the phone. Development server: `npm run dev` at <http://localhost:5173>.

## 13. Reproducing the benchmarks

```bash
npm run bench
```

About 50 minutes on the development machine (most of it the optical sweep); writes
CSV, JSON, SVG charts, `environment.json` and `SUMMARY.md` to `artifacts/benchmarks/`.
Parts: `node benchmarks/transport.ts`, `node benchmarks/micro.ts`,
`node benchmarks/optical.ts [--only fps,ecc,...]`, `node benchmarks/multi-qr.ts`.
A quick check: `npm run bench:smoke` (about two minutes, output in `artifacts/tmp/`).
All seeds are fixed; wall-clock timings vary between runs, everything else is
deterministic.

## 14. Artifacts

| What                               | Where                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Source                             | `packages/`, `apps/web/`, `cli/`, `benchmarks/`, `tests/`, `scripts/`                                                                |
| Production web build               | `apps/web/dist/` (after `npm run build`)                                                                                             |
| Protocol specification and vectors | `docs/protocol/`, `test-vectors/vectors.json`                                                                                        |
| Research                           | `docs/research/` (report, literature review, implementations, algorithm comparison, gaps, references)                                |
| Research report PDF                | `artifacts/report/PhotonTransfer-Research-Report.pdf`                                                                                |
| Benchmarks                         | `artifacts/benchmarks/` (`SUMMARY.md`, CSV, JSON, `charts/`, `history/`)                                                             |
| Demo                               | `artifacts/demo/` (inputs, outputs, `animations/*.gif`, `integrity.json`, `video/sender.webm`, `video/receiver-virtual-camera.webm`) |
| Screenshots                        | `docs/screenshots/`                                                                                                                  |
| Fuzz log                           | `artifacts/test-results/fuzz.txt`                                                                                                    |
| Sample files                       | `test-data/`                                                                                                                         |
| Architecture, security, user guide | `docs/architecture/`, `docs/security/`, `docs/user-guide/`                                                                           |
| Physical test procedure            | `docs/PHYSICAL_ACCEPTANCE_TEST.md`                                                                                                   |
| Progress log                       | `PROGRESS.md`                                                                                                                        |

## 15. Known limitations

- Optical figures are simulated; real rates will be lower and dense profiles may not work
  on a given phone until checked.
- The whole file is held in memory on both sides; default limits are 16 MiB to send and
  64 MiB to receive, and at simulated Balanced rates a megabyte takes about a minute and a
  half.
- A display running at the camera's own frame rate can lock out of phase and stall; the
  profiles stay at or below half the usual 30 fps.
- A code with corners outside the camera frame does not decode at the denser profiles.
- Unencrypted transfers are neither confidential nor authenticated.
- The Lab runs on the main thread and can make the page sluggish during large
  simulations.

## 16. Suggested next steps

1. Run the physical acceptance procedure on several phones and replace the profile
   defaults with measured values.
2. Calibrate the optical simulator against those measurements.
3. Test on Safari (iOS) and Firefox; fix whatever differs.
4. Stream reassembly to disk to lift the memory limit.
5. Optional receiver-to-sender calibration code.
6. RaptorQ as an additional transport if large files become practical.
7. Native capture on mobile for control over focus and exposure.

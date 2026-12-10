# PhotonTransfer progress log

This file is the hand-over note for whoever (or whichever session) continues the work.
It records what exists, what was run and with what result, and what is still open.

Last updated: 2026-12-10.

## Current phase

Phase 8 of 8 (packaging and final delivery). Phases 1 to 7 are complete; see
`FINAL_DELIVERY.md` for the acceptance checklist.

## Phase status

| Phase                               | Status                                 | Notes                                                                           |
| ----------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------- |
| 1. Research and foundation          | done                                   | `docs/research/`, `docs/architecture/TECHNOLOGY_DECISIONS.md`                   |
| 2. Minimum working optical transfer | done                                   | sequential transport, QR encode/decode round trip, CLI `encode`/`render`/`scan` |
| 3. Reliable transfer                | done                                   | RLF fountain code (default), LT, late join, repeated manifest, loss simulator   |
| 4. Product application              | done                                   | `apps/web` (send, receive, lab, settings, help), PWA, workers                   |
| 5. Security and robustness          | done                                   | AES-256-GCM + PBKDF2, limits, property tests, fuzzing, threat model             |
| 6. Performance engineering          | done                                   | `benchmarks/`, profiles and decoder defaults chosen from the sweeps             |
| 7. Advanced research                | done                                   | multi-code spatial multiplexing experiment (kept out of the product path)       |
| 8. Packaging and delivery           | done except physical-device validation | see "Blockers"                                                                  |

## Decisions (short form; rationale in `docs/architecture/TECHNOLOGY_DECISIONS.md`)

- One TypeScript codebase run by Node type stripping and bundled by Vite. No Rust/WASM core:
  the protocol core is three orders of magnitude faster than the optical channel, and no
  Rust toolchain was installed.
- QR encode: `qrcode-generator`. QR decode: `zxing-wasm` (ZXing-C++). `BarcodeDetector` is not
  used because it returns text only and is missing in several browsers.
- Frame encoding default: raw bytes in QR byte mode. Base45 in alphanumeric mode is supported
  as a fallback for decoders that cannot return raw bytes (costs about 3% capacity).
- Default transport: dense random linear fountain over GF(2) ("RLF"), systematic, decoded by
  online Gaussian elimination. LT and sequential repetition are kept for comparison.
  Not RaptorQ; no RFC 6330 claim.
- Compression: DEFLATE, used only when it saves at least 3%.
- Encryption: WebCrypto AES-256-GCM, PBKDF2-HMAC-SHA256 with 600,000 iterations.
- No backend, no accounts, no analytics. Static files plus a generated service worker.
- Native and desktop wrappers: not built (see `FINAL_DELIVERY.md` section 9).

## Environment used

macOS 27.2 (arm64, Apple M6, 12 cores, 24 GB), Node 26.13.1, npm 11.20, Chromium via
Playwright 1.65. Not installed: Rust, Go, ffmpeg, pandoc.

## Commands and results (most recent run of each)

| Command                                                      | Result                                            |
| ------------------------------------------------------------ | ------------------------------------------------- |
| `npm run typecheck`                                          | pass                                              |
| `npm run lint`                                               | pass (0 problems)                                 |
| `npm run format:check`                                       | pass                                              |
| `npm test` (vitest: unit, integration, property, fuzz smoke) | see "Test log"                                    |
| `npm run build`                                              | pass                                              |
| `npm run test:e2e` (Playwright, 4 projects)                  | see "Test log"                                    |
| `npm run fuzz`                                               | see "Test log"                                    |
| `npm run licenses`                                           | 11 production dependencies, all on the allow-list |
| `node benchmarks/run-all.ts`                                 | results in `artifacts/benchmarks/`                |

## Test log

Final acceptance run, 10 December 2026 (Apple M6, macOS 27.2, Node 26.13.1):

- `npx vitest run`: 192 of 192 passed (11 files).
- `npx playwright test`: 25 of 25 passed (desktop, mobile, camera, camera-encrypted projects).
- `PHOTON_DEMO=1 npx playwright test --project=demo`: 2 of 2 passed; videos in `artifacts/demo/video/`.
- `node tests/fuzz/run-fuzz.ts --seconds 120 --seed 20261211` on the final code: about 47 million iterations, no failures (`artifacts/test-results/fuzz.txt`). An earlier 300 s run (seed 20261210, about 61 million iterations, before the last receiver fixes) is kept beside it.
- `node scripts/make-demo.ts`: 12 of 12 files byte-identical through render, GIF and scan; wrong password refused.
- `node benchmarks/run-all.ts`: completed (transport 9 s, components 46 s, optical 2767 s); robustness and component parts re-run afterwards with added rotation cases.
- Not run: the GitHub Actions workflow (nothing was pushed) and any physical-device test.

## Defects found and fixed during development

| Defect                                                                                         | Cause                                                                                                                       | Fix                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App shell loaded offline but scripts did not                                                   | Cache lookups honoured `Vary: Origin`, which static hosts add for module scripts                                            | Service worker matches with `ignoreVary` (`apps/web/vite.config.ts`); covered by `tests/e2e/offline.spec.ts`                                                                         |
| Sender refused small symbol sizes ("frame too small to carry the manifest")                    | Manifest did not shrink the file name to fit the optical frame                                                              | Name is shortened to fit `maxPacketBytes`; error kept for frames too small for any manifest                                                                                          |
| Transfers stalled forever at some display/camera rate ratios (found by the optical simulation) | Manifest every 24 frames landed on the same never-captured beat phase; round-robin repair could starve a block the same way | Default manifest interval is prime (23); repair rounds rotate their starting block; `tests/unit/transfer.test.ts` covers seven capture patterns                                      |
| A hostile manifest could make the receiver allocate tens of gigabytes (found in spec review)   | Decoder matrices were sized from manifest fields without a ceiling                                                          | Working memory is computed from the manifest and refused above `maxDecoderBytes` before any allocation; manifest packets over 4112 bytes are rejected; `tests/unit/security.test.ts` |
| Sender's elapsed-time readout stayed at 0.0 s (found reviewing a screenshot)                   | State updater read a variable that had already been advanced                                                                | Increment computed before scheduling the update; asserted in `tests/e2e/app.spec.ts`                                                                                                 |
| A "Full screen" button was drawn over the bottom of the code                                   | Overlay bar shown outside full-screen mode                                                                                  | Bar only exists in full screen and sits beside the code in landscape                                                                                                                 |
| Parameter-property syntax rejected by Node                                                     | Node strips types only                                                                                                      | `erasableSyntaxOnly` in tsconfig, explicit fields                                                                                                                                    |

## Known limitations and open items

1. **No physical-device measurements.** Every optical figure comes from the software camera
   model or from Chromium's fake camera. The procedure for a real test is in
   `docs/PHYSICAL_ACCEPTANCE_TEST.md`.
2. Throughput is limited by the channel (tens of kilobytes per second in simulation). Files of
   many megabytes take many minutes; the UI states the estimate up front.
3. Memory: sender and receiver hold the whole transfer in memory (about 6 to 7 times the file
   size at peak in the Node benchmark, including test copies). The receiver refuses transfers
   over a configurable limit (default 64 MiB).
4. Key derivation is PBKDF2, not a memory-hard function.
5. Unencrypted transfers are not authenticated against an active attacker with a second
   screen; they can only make a transfer fail (hash mismatch), not make a wrong file verify.
6. No MP4 output for demo videos without ffmpeg; Y4M and WebM (browser recording) are produced.
7. No native or desktop package.

## Backlog (highest value first)

1. Run the physical acceptance procedure on two or three phone/laptop pairs and retune the
   profiles from real captures.
2. Streamed (disk-backed) reassembly through the Origin Private File System for files beyond
   memory limits.
3. Argon2id as a second KDF id.
4. Receiver feedback code (a QR the receiver shows at the end) so the sender can stop early.
5. Sparse or structured repair symbols (Raptor-style precode) if block sizes above about
   4,000 symbols are ever needed; today dense elimination is fast enough.
6. Colour or multi-code layouts: the multi-code experiment is in `benchmarks/multi-qr.ts`.

## Blockers

Physical cameras and second devices are not available to the build environment. Nothing else
is blocked.

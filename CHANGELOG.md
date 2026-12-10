# Changelog

All notable changes to this project are recorded in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-10

First release. Everything listed below exists in the repository at this version. Optical behaviour has been exercised in software simulation and with
Chromium's virtual camera only; no physical-device testing has been done.

### Added

#### Protocol engine (`@photon/core`)

- POTP version 1 packet format: MANIFEST and DATA packets with a CRC-32C trailer, 32-bit session ids, and manifest extensions with a critical bit.
- Sender pipeline: SHA-256 of the file, optional DEFLATE compression, optional encryption, a block plan, and a deterministic endless frame schedule in which
  `frame(n)` is a pure function of the frame index, with the manifest repeated every 23 frames by default.
- Three transports: a systematic dense random linear fountain code over GF(2) (`rlf`, the default), an LT code (`lt`), and sequential repetition (`seq`) as
  a baseline.
- Block decoders: online Gaussian elimination, a peeling decoder for LT, and a direct store for the sequential transport.
- Receiver: session tracking, buffering of data that arrives before the manifest, joining a transmission part-way through, rejection of conflicting
  manifests, per-outcome packet counters, and finalisation that returns a file only after its SHA-256 digest matches.
- Automatic compression that is applied only when it saves at least 3%, with a sample probe for large inputs.
- Password-based encryption of contents and metadata: PBKDF2-HMAC-SHA256 (600,000 iterations by default, random salt) and AES-256-GCM through WebCrypto,
  with the manifest header as associated data.
- Receiver limits on transfer size, reconstructed file size, decoder working memory, manifest packet size, pre-manifest buffering and tracked sessions, all
  checked before allocation; a decompression ceiling at the declared file size.
- File-name and MIME-type sanitisation on both sender and receiver.

#### QR layer (`@photon/qr`)

- QR generation in byte mode, and in alphanumeric mode with Base45 (RFC 9285) framing.
- Pixel-exact rasterisation with a four-module quiet zone.
- Decoding through ZXing-C++ compiled to WebAssembly, with thorough and fast option sets and corner positions.
- Capacity arithmetic for every QR version and error-correction level.
- Three transmission profiles: Compatibility, Balanced and High performance.

#### Simulators (`@photon/sim`)

- Seeded packet-channel models: random, burst (Gilbert-Elliott) and periodic loss, duplication, reordering, corruption, late start and interruption.
- Software optical simulator: display timing, camera pose and perspective, exposure and rolling shutter, blur, motion blur, tone, noise, occlusion, cropping
  and JPEG artefacts, using the real QR encoder and decoder.
- Y4M and PNG helpers.

#### Command-line tool (`photon`)

- `encode`, `render`, `decode` (alias `scan`), `inspect`, `simulate`, `benchmark` and `verify`, each with `--json` output.
- The `.potp` packet stream file format.
- Rendering to PNG frames, animated GIF and Y4M video, and to MP4 or WebM when `ffmpeg` is available.
- Passwords from `--password` or the `PHOTON_PASSWORD` environment variable.

#### Web app (`apps/web`)

- Send page: file selection by picker or drag and drop, several files bundled as one ZIP, profile selection, optional password, advanced settings, a
  transfer estimate, full-screen display, pause, resume, stop and optional automatic stop.
- Receive page: camera selection, live code outline, progress and statistics, password entry during reception, verification, saving, and decoding from a
  video recording.
- Lab page: transport comparison, recovery curves, packet inspector, optical budget table with a test stream, and on-device performance measurements, with
  JSON and CSV export.
- Settings page: theme, camera resolution, decoder effort, size limits, estimate and manifest settings, optional local transfer history, and offline
  controls.
- Help page.
- Two Web Workers (sender and receiver engines) so that encoding and decoding stay off the UI thread; frame backpressure with one frame in flight.
- Installable offline PWA: web app manifest, icons, a generated service worker that precaches the build, and an offline status indicator in the footer.
- Content-Security-Policy restricting the app to its own origin; bundled fonts; no network requests after load, no accounts, no analytics.
- Light and dark themes, keyboard navigation and a skip link.

#### Tooling and quality

- Unit, integration and property tests (vitest, fast-check), a seeded fuzzer with a smoke run in the test suite, and golden test vectors.
- Playwright browser tests: user flows, offline operation, accessibility checks with axe-core, mobile layout, and end-to-end reception through Chromium's
  fake camera, including an encrypted transfer.
- Benchmark suites for transport simulation, component timings and optical simulation, with a generated summary.
- `scripts/serve-https.ts` for serving the build over HTTPS on a local network; `scripts/check-licenses.ts`; generators for vectors, test data and icons.
- CI workflow: formatting, lint, type check, `npm audit`, licence check, tests, build, browser tests and a benchmark smoke run.
- `Dockerfile` that builds the static app and serves it with nginx.
- Documentation: architecture overview, technology decisions, API reference, threat model, user guide, research notes, third-party notices and contributing
  guide.

### Not included

- No native iOS, Android or desktop application. The installable PWA is the cross-platform app.
- No RaptorQ implementation and no claim of RFC 6330 conformance.
- No results from physical devices.

### Known limitations

- See "Known gaps" in `docs/security/THREAT_MODEL.md`, in particular: unencrypted transfers have no origin authentication (the first manifest seen wins),
  the receiver cannot be told to require encryption, and password strength is not enforced.

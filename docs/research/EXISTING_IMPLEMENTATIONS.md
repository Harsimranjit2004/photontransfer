# Existing Open-Source Implementations

Research snapshot taken 2026-12-10. Everything below was read in this session from the URLs in "Sources" (READMEs, source files, specs, GitHub/npm/crates.io API metadata). Performance figures are the projects' own claims under their stated conditions; none were reproduced. "Last push" is GitHub's `pushed_at`; "not determined" means it was not read.

## Summary comparison

| Project | Stack | Licence | Last activity seen | Cross-frame coding | Bytes inside QR | Claimed rate (their conditions) |
|---|---|---|---|---|---|---|
| TXQR | Go (gomobile, GopherJS) | MIT | last master commit 2019-01-10 | LT (google/gofountain), fixed redundancy loop | Base64 text + text header | 13 KB in 501 ms best case |
| QRXfer | TS, React, Vite | **none declared** | 2026-09-03 | LT, own implementation | raw byte mode | none published |
| QR-Stream | TS library (npm) | MIT | 2026-09-28 | none: repeat carousel + per-cycle shuffle | Base64 text | none published |
| Prometheus | Swift, iOS | MIT | 2020-11-11 | none described (resend on loss) | not determined | "maximum stable throughput of 204 kbps" |
| Optical Transfer | TS core + React Native | MIT | 2026-10-22 | LT (derived from Decimen) | Base64 text | none published |
| Decimen (jdb-swissknife fork) | TS, Vite, zxing-wasm | MIT (fork); **upstream now AGPL-3.0-or-later** | fork 2026-08-02; upstream 2026-11-25 | LT, robust soliton | raw byte mode | 128-129 KB/s (fork README); upstream 418.5 KB/s |
| qrs (qifi-dev/qrs) | TS, Nuxt | MIT | 2026-10-20 | LT (`luby-transform` npm) | Base64 text | none read |
| qram | JS | BSD-3-Clause | 2026-07-31 | LT | base64url text (in README example) | none |
| UR / Multipart UR | spec + C++/Swift/TS/Rust libs | BSD-2-Clause-Patent (bc-ur) | bc-ur 2023; spec repo not determined | hybrid: fixed-rate then XOR fountain | Bytewords in alphanumeric mode | none |
| BBQr | spec + TS/Python | "Unlicense" (public domain) | 2026-07-27 | none (all N parts needed, any order) | Hex or Base32 in alphanumeric mode | none |
| libcimbar | C++ (OpenCV), WASM encoder | **MPL-2.0** | 2026-11-18 | wirehair fountain + per-frame Reed-Solomon | n/a (custom colour barcode) | 852 kbit/s (~106 KB/s) |
| wirehair | C/C++ | BSD-3-Clause | 2026-12-10 | fountain codec library | n/a | "about N + 0.02 packets" |
| raptorq (Rust) | Rust | Apache-2.0 | 2026-12-05 (v2.0.2) | RaptorQ RFC 6330 | n/a | see section |
| RaptorQR / QRSend | TS + WASM | MIT / Apache-2.0 | 2026-07-13 / 2026-12-06 | RaptorQ | not determined | none read |
| ZXing-C++ | C++20 | Apache-2.0 | 2026-12-10 (v3.2.2) | n/a (decoder) | returns raw bytes | n/a |
| zxing-wasm | TS + WASM | MIT (+ Apache-2.0, BSD-3 parts) | 2026-12-10 (npm 3.1.8) | n/a | `bytes: Uint8Array` | n/a |
| Nayuki QR generator | Java, TS, Python, Rust, C++, C | MIT | 2026-11-19 | n/a (encoder) | `encodeBinary` byte mode | n/a |
| BarcodeDetector API | browser built-in | n/a | experimental | n/a | `rawValue` is a string | n/a |

## Projects

### TXQR
- URL: https://github.com/divan/txqr. Go; reused on iOS via gomobile and in the browser via GopherJS/Vecty. MIT. Last commit on master 2019-01-10 (GitHub `pushed_at` 2024-04-21). Effectively unmaintained.
- Protocol v1 (first post): each frame is the text `NUM/TOTAL|data`, looped; binary is Base64 encoded first.
- Protocol v2 (current `encode.go`): frame is `blockCode/chunkLen/total|data`, where the blocks come from `gofountain`'s Luby codec seeded with a fixed Mersenne Twister seed (200). It is not a true endless fountain: the encoder pre-generates `numChunks * redundancyFactor` blocks (default 2.0) and loops them, because the API and the GIF-based tester needed a fixed frame list. Decoding uses gozxing with `PURE_BARCODE` and returns text.
- Measured results, repetition code (post 1): 13 KB of random bytes, phone on a tripod reading a monitor; sweep of 3-12 fps, 100-1000 bytes per frame in steps of 50, all four ECC levels, about 4 hours. Best single run 1.4 s ("almost 9KB/s") at 11 fps, 850 bytes, level M; the author adds that at such settings frames were often missed and runs timed out. Timeouts were recorded as 30 s. "Sane" chunk sizes were 550 and 900 bytes; 1000 bytes was "almost guaranteed" to time out. Best fps band 6-7. Level L was the clear winner on ECC. Stated typical expectation: 1-2 KB/s.
- Measured results, LT code (post 2): same 13 KB payload, roughly half a day of automated runs, ECC level not varied. Record 501 ms at 12 fps, 1850 bytes per QR, level L; the author calls this "almost 25kbps" (13 KB in 0.5 s works out to about 26 KB/s, so the unit in the post looks loose). Most runs finished in under 4 s. Chunk sizes 1400-1700 gave many timeouts while 1800-2000 were among the best. Fps mattered little and the cap was raised to 15 fps. The author assumed no more than about 20% of frames skipped. No per-block LT overhead figure is given beyond the 2.0 redundancy default.
- Strengths: the only project here with a published parameter sweep; an automated tester design (WebSocket side channel, CSV output) worth copying. Weaknesses: Base64 plus text header, fixed redundancy, one phone and one monitor, old code.
- Reuse: ideas and benchmark method only (Go).

### QRXfer
- URL: https://github.com/OsamaQh4/qrxfer. TypeScript, React, Vite, vitest. No LICENSE file in the tree and GitHub reports no licence, so the code cannot be reused. Last push 2026-09-03.
- Pipeline: compress (pako), SHA-256, split into k blocks, LT encode (soliton, peeling decoder, 4-byte seed per symbol), one symbol per QR. The README states `k x 1.1-1.3` symbols as the expected need (a design statement, not a measurement).
- Frame (from `frame.ts`): magic `QX`, version, transferId u32, fileLength u32, payloadLength u32, blockSize u16, k u32, compressed flag, name length + name, 32-byte SHA-256, seed u32, data. Fixed part is 59 bytes plus the file name, repeated in every frame.
- QR: `qrcode` package with a `{data, mode: 'byte'}` segment (default level M); decode with zxing-wasm `readBarcodes(imageData, {formats:['QRCode'], tryHarder:false, maxNumberOfSymbols:1})`, taking `.bytes`. The README explains the choice: jsQR-style decoders run byte-mode content through UTF-8 and corrupt binary.
- Has an offscreen-canvas loopback benchmark page and IndexedDB history. No results published.
- Weakness: about 60+ bytes of header per frame. Reuse: design reference only (no licence).

### QR-Stream
- URL: https://github.com/upekshaip/qr-stream, npm `@upekshaip/qr-stream` 0.1.2 (2026-09-03). TypeScript. MIT. Last push 2026-09-28.
- Wire protocol `qrstream/1`: META frame `M|<base64(JSON FileMeta)>`; DATA frame `D|<seq>|<total>|<crc32hex>|<base64(chunk)>`. CRC-32 per chunk, SHA-256 per file, optional AES-256-GCM with PBKDF2 (600 000 iterations by default, count carried in-stream).
- No erasure code. Chunks loop as a carousel; META repeats every `metaEvery` frames; `rotatePerCycle` shuffles each cycle so a slow receiver does not phase-lock onto the same subset. "Selective retransmission" means a human relays the missing sequence numbers back to the sender.
- 1x1, 2x2 or 3x3 QR grids per frame; frame interval 100-1000 ms. Detection by native `BarcodeDetector` on Chromium, jsQR elsewhere (grids need a `gridHint` and aligned framing on jsQR). Includes a headless channel simulator with a seeded PRNG.
- Reuse: MIT; the phase-lock argument, capacity guards (`QrCapacityError` at plan time) and the simulator API are good patterns. Base64 text and no fountain make the protocol itself unsuitable.

### Prometheus
- URL: https://github.com/weihengpan/Prometheus. Swift, iOS 13+, Xcode 11.6+. MIT. Last push 2020-11-11. A CUHK undergraduate summer research project (2020).
- Splits a file into segments, one QR at a time; a first QR carries transfer metadata. Modes named in the README: single QR, alternating single QR, nested QR with dual camera (telephoto + wide), and a duplex mode in which the receiver's flashlight signals the sender after a calibration step.
- Loss handling per README: if packets are missing, resend the file. No erasure coding is described. Header layout and in-QR encoding: not determined.
- Claim: "maximum stable throughput of 204 kbps" (conditions not stated in the README; iPad sender recommended).
- Operating advice: receiver frame rate at least twice the sender's in single/nested mode; devices on stands; maximum brightness; heat reduces performance over time.
- Reuse: none for TypeScript; the 2x sampling rule and the thermal warning are useful.

### Optical Transfer
- URL: https://github.com/tristanheilman/optical-transfer. TypeScript monorepo: `@optical-transfer/core` (dependency-free, Node/browser/Hermes), a React Native package (react-native-qrcode-svg + react-native-vision-camera v5) and a GIF package. MIT. Last push 2026-10-22. Status badge: experimental.
- Fountain codec and frame protocol are derived from Decimen's MIT-era code, with the upstream notice kept. 20-byte little-endian header: magic `D1 0C`, sessionId u16, seq u32 (drives the fountain PRNG), k u16, blockLen u16, totalLen u32, FNV-1a u32 of the payload. Receiver needs "any ~k x 1.15 distinct frames". Optional compression behind a 1-byte codec envelope.
- Binary handling: frames are carried as Base64 text because mobile scanners return UTF-8; the README puts the cost at about 33% density and lists a raw-bytes path as future work.
- Tests drive a simulated channel with 30% drops and reordering. iOS send and receive validated on devices; Android receive not done.
- Reuse: high. MIT, pure TS core, small header. Integrity is only a 32-bit FNV-1a hash.

### Decimen (jdb-swissknife/qr-data-transfer)
- URL: https://github.com/jdb-swissknife/qr-data-transfer. This is a GitHub fork of https://github.com/bashalarmistalt/decimen-optical-transfer. The fork's LICENSE is MIT (Copyright 2026 BashAlarmist); last commit 2026-08-02.
- Licence warning: upstream's README says it is AGPL-3.0-or-later "as of v0.4.0" (LICENSE commit dated 2026-08-09) and that releases up to v0.3.0 remain MIT. Upstream now uses `decimen-codec`, an AGPL custom zxing-cpp build. Only the MIT-era code (this fork, or upstream tags up to v0.3.0) is safe to study closely for a permissive project.
- Stack: TypeScript, Vite, service-worker PWA, plus single-file standalone sender (about 55 KB) and receiver (about 1.3 MB with the 940 KB decoder WASM inlined).
- Protocol: the same 20-byte header as above; the protected payload is a file container (magic `DCF2`, filename, media type, SHA-256; gzip via `CompressionStream` only when it shrinks the data). Files up to 64 MB. LT with robust soliton; subset derived from the sequence number.
- QR: node-qrcode on the sender, raw byte mode, ECC level L by default; receiver uses zxing-wasm in a worker pool fed by `requestVideoFrameCallback`, `readBarcodes(img, {formats:['QRCode'], maxNumberOfSymbols:1})`, reading `.bytes`. Frames are dropped when all workers are busy.
- Defaults: 60 tx fps (tuned for a 120 Hz sender; README advises 24-30 on 60 Hz screens) and 2953 bytes per frame (version 40); fall back to 1465 bytes (version 27) for arbitrary monitors or distance.
- Claims: fork README says the "parent experiment" reached about 128 KB/s handheld and 186 KB/s propped using denser frames, a 120 fps ProMotion sender and stacked codes; a screenshot caption shows 129.2 KB/s on a 2 MB image. Upstream README (AGPL version) lists 418.5 KB/s sustained desktop to phone (Odyssey G9 to iPhone 17 Pro Max, 1.0 MB in 2.5 s, 4 codes) and 199.2 KB/s phone to phone (2 codes), each linked to a run report.
- Documented pitfalls: `Math.log` differs between V8 and JavaScriptCore, so the soliton table needs a deterministic log; iOS silently gives 30 fps for `frameRate: {ideal: 60}` and needs `{exact: 60}` with fallback; `requestVideoFrameCallback` loops outlive their stream; progress should track frames collected because LT peeling completes in a late cascade; a gzip bomb guard is needed on inflate; camera does not work from `file://` on iOS Safari or Android Chrome.

### qrs
- URL: https://github.com/qifi-dev/qrs (github.com/antfu/qrs returned 404 through the API). TypeScript, Nuxt app plus packages `luby-transform` (npm 0.3.0, MIT), `@qifi/generate` and a CLI. MIT. Last push 2026-10-20.
- LT block layout (`blockToBinary`): Uint32 degree, Uint32 per source index, then k, bytes, checksum (CRC32 XOR k), then data. Indices are listed explicitly, so the header grows with degree (16 bytes + 4 per index).
- QR: `uqr` renders the Base64 string (js-base64); scanning uses `qr-scanner`. Default slice size 1000 bytes. GIF export with a 1.5x block-count default.
- Reuse: `luby-transform` is a ready MIT TS library, but the native-endian `Uint32Array` header and explicit index list are wasteful for QR frames.

### qram
- URL: https://github.com/digitalbazaar/qram. JavaScript, npm 0.3.9. BSD-3-Clause. Last push 2026-07-31. LT codes, transport-agnostic; the README example renders `base64url.encode(packet.data)` with `qrcode`, scans with jsQR, and offers a `requestAnimationFrame`-based frame timer (example at 30 fps). States that it reuses ideas from TXQR. Packet header: not determined.

### Blockchain Commons UR and Multipart UR
- Specs: BCR-2020-005 (UR) and BCR-2024-001 (Multipart UR guide). Reference C++ library https://github.com/BlockchainCommons/bc-ur (BSD-2-Clause-Patent, last commit 2023-06-21); the README lists Swift URKit, Rust `ur-rs`, and the NGRAVE TypeScript port (ngraveio/bc-ur, MIT per GitHub).
- Payload must be deterministic CBOR, encoded as Bytewords so the QR can use alphanumeric mode, with the URI form `ur:<type>/<seqNum>-<seqLen>/<data>`.
- Hybrid coding: parts 1..seqLen are the plain fragments; parts with seqNum > seqLen are XOR mixes. The mix is chosen by Xoshiro256** seeded from the message CRC-32 (stretched with SHA-256) and seqNum; degree weights follow a harmonic series 1/1..1/seqLen sampled with the Walker-Vose alias method. Each part is the CBOR array `[seqNum, seqLen, messageLen, checksum, data]`.
- Reuse: the "systematic first pass, then rateless" structure is a good idea to borrow. The format is tuned for small wallet payloads and scanners that only return text.

### BBQr
- URL: https://github.com/coinkite/BBQr. Spec plus TypeScript and Python code; other language ports are linked. Licence file is `UNLICENSE.md` (public domain dedication); GitHub shows NOASSERTION. Last push 2026-07-27. README status: "Deployed Widely".
- Header: 8 characters, `B$` + encoding (`H` hex, `2` Base32, `Z` zlib with wbits=10 then Base32) + file type + two base-36 digits for total + two for index. Alphanumeric mode only.
- The spec states Base32 puts 5.0 bits into 5.5 QR bits, and that Base64 is avoided because its character set forces 8-bit mode. Maximum 1295 parts; 3,470,600 bytes with Base32.
- No redundancy: "All N QR codes must be scanned", in any order.
- Reuse: the Base32-in-alphanumeric trick is the best text-safe fallback (about 91% of raw capacity by the spec's own ratio, against about 75% for Base64 in byte mode).

### libcimbar
- URL: https://github.com/sz3/libcimbar. C++ with OpenCV and GLFW; encoder also builds to WASM/asm.js (cimbar.org); decoder is the Android app sz3/cfc (repo MIT). **MPL-2.0** (file-level copyleft). Last push 2026-11-18.
- Not QR: 1024x1024 image of 8x8 tiles, 16 symbols (4 bits) and 4 colours (2 bits) per tile; 9300 raw bytes, 7500 after Reed-Solomon at 30/155. Files are zstd-compressed, then wirehair fountain-coded (6 bytes of bookkeeping per 744), capped at about 33 MB.
- Claims (PERFORMANCE.md): mode B, 4,689,084 bytes after compression in 44 s = 852 kbit/s (~106 KB/s), measured with cfc on a Snapdragon 625 using 4 threads, sender cimbar.org; "the camera is usually the bottleneck". A beta mode S is described as "safely >1 Mbit/s". Format decodes down to 700x700 capture.
- Notes: the `shakycam` option lets the receiver detect and discard in-between frames; ambient light helps more than screen brightness.
- Reuse: no code (MPL, C++/OpenCV, no browser decoder seen). Useful as the density ceiling reference.

### wirehair
- URL: https://github.com/catid/wirehair. C/C++. BSD-3-Clause. Last push 2026-12-10. README now opens with a notice that it is superseded by catid/serval. Claims recovery "on average" at "about N + 0.02 packets", O(N) time, and that it is inefficient for N under about 128. A WASM or JS build was not found in this session.

### RaptorQ options
- Rust crate https://github.com/cberner/raptorq: RFC 6330, Apache-2.0, v2.0.2 (crates.io, 2026-11-19). README states reconstruction probability after K + h packets is `1 - 1/256^(h+1)`. `std` is an optional default feature; no WASM target is documented in the README. README benchmarks (1280-byte symbols) on a Raspberry Pi 3 B+ show decode at roughly 68-211 Mbit/s depending on symbol count, far above any optical channel rate.
- The npm package `raptorq` (1.7.24, 2023-06-20) points at the same repo; its contents were not inspected.
- `@raptorqr/raptorq-wasm` 0.1.1 (MIT, 2026-07-13): wasm-bindgen build of cberner/raptorq exposing `encode_packets(data, max_transport_payload_size, repair_percent)` and `RaptorQDecoder.push()`. `@raptorqr/core` wraps it with an 8-byte transport header and CRC32C trailer. No repository URL in the npm metadata; maturity not determined.
- `@qrsend/web` 0.1.19 (Apache-2.0, 2026-12-06, github.com/igarinpiano/qrsend): RaptorQ fountain over QR, BLAKE3 hashes, WASM core "about 320 kB gzipped". Details not inspected.

### ZXing-C++ and zxing-wasm
- https://github.com/zxing-cpp/zxing-cpp: C++20, Apache-2.0, release v3.2.2 on 2026-12-10, thread safe, has its own WASM wrapper directory. Reads QR Model 1/2, Micro QR and rMQR.
- https://github.com/Sec-ant/zxing-wasm: npm 3.1.8. Own code MIT; bundles zxing-cpp (Apache-2.0) and zint (BSD-3-Clause). Web, Node, Bun, Deno. `zxing-wasm/reader` WASM is about 1.04 MiB, writer about 636 KiB. By default the WASM is fetched from jsDelivr; both QRXfer and Decimen override `locateFile` via `prepareZXingModule` to stay offline.
- Result fields: `bytes: Uint8Array` ("Raw / Standard content without any modifications like character set conversions"), `bytesECI`, `text`, `isValid`, `contentType`, `hasECI`, and structured-append fields `sequenceSize`, `sequenceIndex`, `sequenceId`.
- Reader options and defaults: `formats: []` (all), `tryHarder: true`, `tryRotate: true`, `tryInvert: true`, `tryDownscale: true` (`downscaleThreshold: 500`, `downscaleFactor: 3`), `tryDenoise: false`, `binarizer: "LocalAverage"` (others: `GlobalHistogram`, `FixedThreshold` at T=127, `BoolCast` "fastest possible"), `isPure: false`, `maxNumberOfSymbols: 255`, `returnErrors: false`, `textMode`, `characterSet`. The defaults favour accuracy; a streaming receiver should at least set `formats: ["QRCode"]` and `maxNumberOfSymbols` as the two projects above do. The speed effect of each flag was not measured by any source read.
- `writeBarcode` accepts a `Uint8Array`, so the same package can also generate byte-mode QR.

### Nayuki QR Code generator
- URL: https://github.com/nayuki/QR-Code-generator. Java, TypeScript/JavaScript, Python, Rust, C++, C. MIT (stated in the README; GitHub's licence detector shows none). Last push 2026-11-19.
- All 40 versions and 4 ECC levels, min/max version range, manual or automatic mask, optional ECC boost, manual segments and ECI. The TypeScript file exposes `QrCode.encodeBinary(data, ecl)`, `encodeSegments`, `QrSegment.makeBytes` and `getModule(x, y)`.
- Reuse: high; single-file TS, returns a module matrix, so rendering to canvas is under our control.

### BarcodeDetector API
- MDN marks it experimental, secure-context only, available in workers. `detect()` returns `boundingBox`, `cornerPoints`, `format` and `rawValue`, described as "A string decoded from the barcode data". There is no byte accessor, so raw binary QR payloads cannot be read reliably through it.
- Support (MDN browser-compat-data): Chrome Android 83+; desktop Chrome 88+ partial, "Supported on ChromeOS and macOS only"; Edge and Opera partial, macOS only; Firefox no; Safari 17 only behind the "Shape Detection API" preference.

## Lessons for PhotonTransfer

1. Use a fountain code. TXQR's own before/after comparison, and every recent project except QR-Stream and BBQr, moved from carousel to LT because one missed frame costs a whole loop.
2. Send raw bytes in byte mode and decode with zxing-wasm `.bytes`. QRXfer and Decimen do this; projects stuck with string-only scanners pay about 33% (Base64). `BarcodeDetector` is string-only and patchy, so treat it as an optional fast path for a text fallback, with Base32 in alphanumeric mode (BBQr) as the fallback encoding.
3. Keep the per-frame header small and self-describing: Decimen's 20 bytes against QRXfer's 59+ and qrs's degree-dependent header. Derive the block subset from a sequence number or seed.
4. Use ECC level L and let the fountain absorb lost frames (TXQR's sweep and Decimen's default agree).
5. Frame size has a non-monotonic sweet spot (TXQR: 1400-1700 bytes bad, 1800-2000 good on one setup), so make bytes-per-frame and fps tunable and ship a benchmark harness. Decimen's safe fallback is version 27 at 24-30 fps.
6. Consider a systematic first pass followed by rateless parts (Multipart UR), and RaptorQ or a wirehair-class code later: LT needs roughly 1.15x (Decimen, Optical Transfer) to 1.1-1.3x (QRXfer) frames by those projects' statements, against near-zero overhead claimed for RaptorQ and wirehair.
7. Make the soliton table bit-identical across JS engines (deterministic log), demand `{exact: 60}` on iOS and read back `getSettings()`, drop frames when decode workers are busy, and report progress by frames collected.
8. Licences: do not copy from libcimbar (MPL-2.0), upstream Decimen v0.4.0+ (AGPL), or QRXfer (no licence). MIT/Apache/BSD sources: Optical Transfer, the MIT Decimen fork, qrs, QR-Stream, qram, Nayuki, zxing-wasm, raptorq.

## Sources

- https://github.com/divan/txqr, `encode.go`, `qr/qr.go`, `cmd/txqr-gif/main.go`
- https://divan.dev/posts/animatedqr/ and https://divan.dev/posts/fountaincodes/
- https://github.com/OsamaQh4/qrxfer (README, `src/lib/protocol/frame.ts`, `src/lib/qr/decode.ts`, `src/lib/qr/encode.ts`, `package.json`)
- https://github.com/upekshaip/qr-stream (README); npm registry entry for `@upekshaip/qr-stream`
- https://github.com/weihengpan/Prometheus (README)
- https://github.com/tristanheilman/optical-transfer (README, `packages/core/src/protocol.ts`)
- https://github.com/jdb-swissknife/qr-data-transfer (README, LICENSE, `shared/protocol.ts`, `receive/worker.ts`, `shared/qr-raster.ts`)
- https://github.com/bashalarmistalt/decimen-optical-transfer (README, LICENSE, LICENSE commit history)
- https://github.com/qifi-dev/qrs (README, `packages/luby-transform` README and `src/shared.ts`, `app/components/Generate.vue`, `Scan.vue`, `package.json`)
- https://github.com/digitalbazaar/qram (README)
- https://github.com/BlockchainCommons/bc-ur (README); https://github.com/BlockchainCommons/Research/blob/master/papers/bcr-2020-005-ur.md and `bcr-2024-001-multipart-ur.md`; GitHub API metadata for ngraveio/bc-ur
- https://github.com/coinkite/BBQr (README, `BBQr.md`, `UNLICENSE.md`)
- https://github.com/sz3/libcimbar (README, `PERFORMANCE.md`, `DETAILS.md`); GitHub API metadata for sz3/cfc
- https://github.com/catid/wirehair (README)
- https://github.com/cberner/raptorq (README, `Cargo.toml`); crates.io API
- npm registry: `raptorq`, `@raptorqr/core`, `@raptorqr/raptorq-wasm`, `@qrsend/web`, `zxing-wasm`, `qram`, `luby-transform`
- https://github.com/zxing-cpp/zxing-cpp (README, latest release)
- https://github.com/Sec-ant/zxing-wasm (README, `src/bindings/readerOptions.ts`, `readResult.ts`, `binarizer.ts`)
- https://github.com/nayuki/QR-Code-generator (README, `typescript-javascript/qrcodegen.ts`)
- MDN: `BarcodeDetector` and `BarcodeDetector.detect()` pages (mdn/content sources) and mdn/browser-compat-data `api/BarcodeDetector.json`
- GitHub REST API repository metadata for every repository listed above

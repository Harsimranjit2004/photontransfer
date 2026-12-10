# Architecture overview

PhotonTransfer sends a file from one device to another as a sequence of QR codes shown on a screen and read by a camera. There is no network path between the
two devices and no server. This document describes how the code is organised and how data moves through it. It describes the implementation as it is; the wire
format is specified separately under `docs/protocol/`.

All optical results quoted anywhere in this project come from software simulation or from Chromium's virtual camera. No physical-device testing has been done.

## Repository layout

| Path            | Package        | Role                                                                                                        |
| --------------- | -------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/core` | `@photon/core` | Protocol engine: packets, block plan, erasure codes and decoders, compression, encryption, sender, receiver |
| `packages/qr`   | `@photon/qr`   | QR encoding, rasterising, decoding (ZXing-C++ as WebAssembly), capacity arithmetic, Base45, profiles        |
| `packages/sim`  | `@photon/sim`  | Packet-loss channel models, optical (camera) simulator, Y4M and PNG helpers                                 |
| `cli`           | `@photon/cli`  | `photon` command-line tool                                                                                  |
| `apps/web`      | `@photon/web`  | React + Vite web app, installable as an offline PWA                                                         |
| `benchmarks`    | -              | Reproducible benchmark suites; output goes to `artifacts/benchmarks/`                                       |
| `tests`         | -              | Unit, property, fuzz (vitest) and browser (Playwright) tests                                                |
| `scripts`       | -              | HTTPS static server, licence check, golden-vector, test-data and icon generators                            |
| `test-vectors`  | -              | Golden vectors an independent implementation should reproduce                                               |

It is an npm-workspaces monorepo. Nothing is compiled ahead of time for Node: every `.ts` file is run directly by Node (version 22.18 or later) using type
stripping, and package `exports` point at `src/index.ts`. Only the web app has a build step (Vite).

## Components

```mermaid
graph TD
  subgraph portable["Portable packages (no DOM, no Node APIs)"]
    core["@photon/core<br/>packets, codes, decoders,<br/>compress, crypto, Sender, Receiver"]
    qr["@photon/qr<br/>encodeFrame, rasterize, decodeImage,<br/>capacity, Base45, profiles"]
  end
  sim["@photon/sim<br/>channel models, optical simulator,<br/>Y4M / PNG"]
  cli["cli (photon)"]
  web["apps/web<br/>React UI + two Web Workers"]
  bench["benchmarks/"]

  fflate[("fflate")]
  qrgen[("qrcode-generator")]
  zxing[("zxing-wasm<br/>(ZXing-C++ as WebAssembly)")]
  img[("jpeg-js, pngjs")]
  react[("react, react-dom")]

  core --> fflate
  qr --> qrgen
  qr --> zxing
  sim --> core
  sim --> qr
  sim --> img
  cli --> core
  cli --> qr
  cli --> sim
  web --> core
  web --> qr
  web --> sim
  web --> react
  web --> fflate
  bench --> core
  bench --> qr
  bench --> sim
```

Notes on the edges:

- `@photon/core` and `@photon/qr` do not depend on each other. Core produces and consumes packet bytes; qr turns packet bytes into a module matrix and an image
  back into packet bytes. The callers (worker, CLI, simulator) join them.
- The web app imports only two subpaths of the simulator, `@photon/sim/channel` and `@photon/sim/transport`, for the Lab page. These do not pull in the optical
  simulator or the image libraries.
- `fflate` is used directly by the web app's sender worker to bundle several files into one stored ZIP.

### Keeping the core portable

`@photon/core` and `@photon/qr` are written against the common subset of the web platform that browsers, Web Workers and Node all provide: typed arrays,
`globalThis.crypto` (WebCrypto), `TextEncoder`/`TextDecoder` and `performance.now()`. They do not touch the DOM, the file system, or Node built-ins.

This is enforced by lint, not by convention. `eslint.config.js` applies two rules to `packages/core/src/**` and `packages/qr/src/**`:

- `no-restricted-globals`: `window`, `document`, `navigator`, `localStorage`, `process`, `Buffer`
- `no-restricted-imports`: `node:*`, `fs`, `path`

`@photon/sim` is deliberately outside this rule (it uses `Buffer` through `pngjs`). Anything that needs a platform (files, camera, canvas, child processes)
lives in `cli/`, `apps/web/` or `scripts/`.

The same source files therefore run unmodified in four places: the browser workers, the CLI, the simulators and the tests.

## Sender data flow

```mermaid
flowchart TD
  F["File bytes<br/>(several files: stored ZIP built in the worker)"] --> H["SHA-256 of the original file"]
  H --> C{"chooseCompression<br/>auto / none / deflate"}
  C -- "saves at least 3%" --> D["DEFLATE (fflate, level 6)"]
  C -- "otherwise" --> P["payload = file bytes"]
  D --> P2["payload = deflated bytes"]
  P --> E{"password set?"}
  P2 --> E
  E -- yes --> K["PBKDF2-HMAC-SHA256 -> AES-256 key<br/>random 16-byte salt"]
  K --> G["AES-256-GCM: metadata (nonce 1) and payload (nonce 2)<br/>associated data = manifest header"]
  E -- no --> M
  G --> M["Manifest packet<br/>session id, flags, transport, symbol size, block size,<br/>transfer length, KDF parameters, metadata, CRC-32C"]
  M --> B["Block plan: payload split into symbols of T bytes,<br/>grouped into blocks of at most K_max symbols"]
  B --> S["frame(n): deterministic schedule<br/>manifest every N frames, then source symbols,<br/>then repair symbols round-robin over blocks"]
  S --> PK["DATA packet: header + symbol + CRC-32C"]
  PK --> Q["encodeFrame: QR module matrix<br/>(byte mode, or Base45 in alphanumeric mode)"]
  Q --> CV["Canvas: integer device pixels per module,<br/>shown at the profile's frame rate"]
```

Details that matter:

- `createSender` does all of the per-file work once (hash, compression decision, key derivation, encryption, manifest) and returns a `Sender`.
- `Sender.frame(n)` is a pure function of the frame index. Pause, resume and seek need no extra state, and the CLI and the web app produce identical packets
  for the same inputs and session id.
- Frame 0 and every `manifestInterval`-th frame (default 23, a prime, so that a camera sampling the display in a short repeating pattern cannot miss every manifest) carry the manifest. The data frames in between first walk every source symbol once in order
  (all three transports are systematic), then emit repair symbols for the `rlf` and `lt` transports in rounds: each round sends one new repair symbol for every block, and the block a round starts with rotates pseudo-randomly so that a periodic capture pattern cannot starve one block. The `seq` transport has no
  repair symbols and simply repeats the source symbols.
- A repair symbol is the XOR of a subset of the block's source symbols. The subset is derived from `(session id, block, symbol id)` by a small integer PRNG
  (`prng.ts`), so the receiver reconstructs the same subset without it being transmitted.
- With compression in `auto` mode, inputs larger than 1 MiB are probed first (a 256 KiB sample from the middle) so incompressible media is not deflated in
  full.
- The advertised file name is sanitised and shortened until the whole manifest fits in one QR frame.

## Receiver data flow

```mermaid
flowchart TD
  CAM["Camera (getUserMedia) or a video file"] --> V["&lt;video&gt; element"]
  V --> GR{"worker idle?"}
  GR -- "no: frame is skipped" --> V
  GR -- "yes" --> BM["createImageBitmap(video)<br/>transferred to the worker"]
  BM --> ROI["Crop to the tracked region of interest<br/>(whole frame until a code has been located)"]
  ROI --> ZX["decodeImage: ZXing-C++ (WebAssembly), QR only"]
  ZX --> UW["unwrapFrame: binary or Base45 framing"]
  UW --> PP["parsePacket: magic, version, CRC-32C,<br/>lengths and ranges"]
  PP --> SES["Session tracking: adopt first manifest,<br/>buffer early data, ignore other sessions"]
  SES --> DEC["Per-block decoder<br/>Gaussian elimination over GF(2) (rlf, lt)<br/>or direct store (seq)"]
  DEC --> ASM["All blocks solved: state 'assembled'"]
  ASM --> RE["finalize: copy symbols into one buffer"]
  RE --> DX["AES-256-GCM decrypt (if encrypted)"]
  DX --> INF["inflateExact (if compressed):<br/>output capped at the declared size"]
  INF --> SHA["SHA-256 compared with the manifest"]
  SHA -- match --> SAVE["File handed to the UI: Save file"]
  SHA -- mismatch --> FAIL["IntegrityError: nothing is returned"]
```

Details that matter:

- `Receiver.push` never throws on malformed input. It returns a status (`manifest`, `useful`, `redundant`, `duplicate`, `buffered`, `foreign`, `rejected`)
  and counts each outcome.
- Data packets that arrive before the manifest are buffered per session id, up to fixed limits, and replayed when the manifest is adopted. A receiver can
  therefore start watching at any point in the transmission.
- Once a manifest is adopted the receiver is bound to that session id. Packets for other session ids are counted as `foreign` and ignored. A different
  manifest that reuses the active session id is rejected as a `conflict`.
- A file is only ever returned from `finalize()` after its SHA-256 digest has matched. Any failure in decrypt, inflate, size or digest puts the receiver in
  the `failed` state and discards the decoders.
- For an encrypted transfer, `unlock(password)` can be called as soon as the manifest has been seen. It decrypts only the small metadata block, which tells
  the receiver immediately whether the password is right, and reveals the file name and size.

## Threads in the web app

The web app runs on three threads: the UI thread and two dedicated Web Workers created with `new Worker(new URL(...), { type: "module" })`. The message
contracts are in `apps/web/src/workers/protocol.ts`.

```mermaid
sequenceDiagram
  participant UI as Main thread (React)
  participant SW as sender.worker
  participant RW as receiver.worker

  Note over UI,SW: Sending (Send page)
  UI->>SW: prepare { files (ArrayBuffers transferred), options }
  SW->>SW: zip if several files, createSender
  SW-->>UI: ready { info: sizes, symbols, frames for one pass }
  loop while transmitting
    UI->>SW: frames { from, count: 8 } when fewer than 6 are buffered
    SW->>SW: sender.frame(n), encodeFrame
    SW-->>UI: frames [ { index, kind, size, modules } ] (buffers transferred)
    UI->>UI: requestAnimationFrame: draw next frame when its deadline passes
  end

  Note over UI,RW: Receiving (Receive page)
  UI->>RW: init { wasmUrl, limits, effort }
  RW->>RW: load ZXing WebAssembly
  RW-->>UI: ready
  loop each video frame, only while the worker is idle
    UI->>RW: bitmap { ImageBitmap (transferred), t }
    RW->>RW: crop to region of interest, decode QR, receiver.push
    RW-->>UI: scan { corners, decodeMs, status }
  end
  opt encrypted
    UI->>RW: unlock { password }
    RW-->>UI: unlock { ok, status }
  end
  UI->>RW: finalize (once status is "assembled" and unlocked)
  RW->>RW: reassemble, decrypt, inflate, SHA-256
  RW-->>UI: file { name, mime, bytes (transferred), sha256, timings }
```

### What runs where

| Thread            | Work                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main              | React rendering, routing, settings, reading `File` objects, drawing the QR canvas, the camera `<video>`, grabbing frames, the save dialog, the Lab |
| `sender.worker`   | ZIP bundling, hashing, compression, key derivation, encryption, symbol generation, QR matrix generation                                            |
| `receiver.worker` | Pixel readback (`OffscreenCanvas`), QR location and decoding (WebAssembly), packet validation, erasure decoding, decrypt, inflate, SHA-256         |

The Lab page is the exception: its simulations and measurements run on the main thread, yielding to the event loop between trials. It is a research tool, not
part of the transfer path.

### Sender timing

The sender's animation loop runs on `requestAnimationFrame`. It keeps a small look-ahead buffer (it asks the worker for 8 more frames whenever fewer than 6
are buffered) and shows the next frame when its deadline has passed. Frames are shown strictly in order: if the worker is late, the frame is delayed rather
than skipped. The page displays the frame rate actually achieved next to the target. A screen wake lock is requested while transmitting, where the browser
supports it.

`QrCanvas` draws every module as a whole number of device pixels with image smoothing off, because blurred module edges reduce the decode rate.

### Receiver backpressure

The camera produces frames faster than a dense QR code can be decoded on some devices. The receive loop never queues frames:

1. A `busy` flag is set when a frame is handed to the worker and cleared when the worker's `scan` reply arrives.
2. The loop is driven by `requestVideoFrameCallback` (falling back to `requestAnimationFrame`). On each callback, if `busy` is set the frame is simply not
   taken.
3. When the worker is idle, the newest frame is captured with `createImageBitmap` and transferred (not copied) to the worker.

So at most one frame is in flight, stale frames are dropped at the source, and decode latency cannot grow. The cost of a dropped frame is absorbed by the
fountain code: any other frame is as useful as the one that was missed.

Where `OffscreenCanvas` or `createImageBitmap` is unavailable, the main thread reads the pixels through a 2D canvas and transfers the `ArrayBuffer` instead.

### Region of interest

After the worker locates a code, it remembers the code's bounding box plus a margin and decodes only that crop on following frames. After two consecutive
misses inside the crop it goes back to the full frame. The corner points are sent to the UI, which draws the outline over the camera preview.

## Memory model

Everything is held in memory. There is no streaming to or from disk in the web app.

Sender:

- The file is read into an `ArrayBuffer` and transferred to the worker.
- The worker keeps the transmitted payload once, as a `Uint32Array` in which every symbol starts on a 32-bit boundary so that repair symbols are word-wise
  XORs. Repair symbols are generated on demand into one scratch buffer and are not stored.
- The Send page refuses inputs above the configured limit (16 MiB by default).

Receiver:

- Each block decoder allocates its memory once, when the first packet for that block arrives, and never grows: `K` symbols of `T` bytes (rounded up to 4),
  plus, for the Gaussian decoder, a `K x K` bit matrix of coefficients. With the default `K_max` of 1024 the matrix is 128 KiB per block.
- Before a manifest has been seen, at most 4 sessions are buffered, each up to 4096 packets or 8 MiB.
- `finalize()` allocates one buffer of the transfer length, and for a compressed transfer one more of the declared file size.
- The verified file is transferred to the main thread and kept as a `Uint8Array` until the user saves it or leaves the page.

The limits (`ReceiverLimits` in `packages/core/src/limits.ts`) are checked when the manifest is adopted, before the decoders are allocated. This includes `maxDecoderBytes`: the receiver computes from the manifest how much working memory all block decoders together would need (symbol storage plus elimination matrices) and rejects the manifest as `over-limit` if that exceeds the ceiling, by default four times `maxTransferBytes` with a floor of 32 MiB. See
`docs/security/THREAT_MODEL.md` for what they do and do not bound.

## Where state lives

| State                                   | Location                                                   | Lifetime                              |
| --------------------------------------- | ---------------------------------------------------------- | ------------------------------------- |
| Prepared transfer (`Sender`)            | `sender.worker` module variable                            | Until the next `prepare` or page exit |
| Frame look-ahead buffer, frame counters | Refs in the Send page                                      | One transmission                      |
| Receive session (`Receiver`), ROI       | `receiver.worker` module variables                         | Until `reset`, cancel or page exit    |
| Progress shown to the user              | React state, replaced by each `scan` message               | One transfer                          |
| Received file bytes                     | React state on the Receive page                            | Until "Receive another" or page exit  |
| Settings                                | `localStorage` key `photon.settings.v1`                    | Until reset or site data is cleared   |
| Transfer history (off by default)       | `localStorage` key `photon.history.v1`, at most 50 entries | Until cleared                         |
| App shell for offline use               | Cache Storage, cache name `photon-<build hash>`            | Until replaced by a newer build       |

Nothing is stored on a server because there is none. The sender has no knowledge of the receiver: the optical link is one-way, so the Send page reports only
what the screen has shown, never what was received.

## Routing, build and offline behaviour

- Routing is hash-based (`#/send`, `#/receive`, `#/lab`, `#/help`, `#/settings`) and implemented in `App.tsx` with a `hashchange` listener. The Lab page is
  loaded lazily.
- Vite builds with `base: "./"`, so the output in `apps/web/dist` is a set of static files that work from any path or static host.
- A small Vite plugin in `apps/web/vite.config.ts` generates `sw.js` at build time. It precaches every build output and every file in `public/`, names the
  cache after a hash of the build, serves same-origin GET requests cache-first, and deletes older caches on activation. The service worker is registered only
  in production builds and only in a secure context.
- The footer shows the offline state reported by `lib/pwa.ts`: "Saving for offline use...", "Ready to work offline", or an explanation of why offline use is
  unavailable.
- `index.html` carries a Content-Security-Policy that restricts scripts, connections, fonts and workers to the app's own origin. Fonts are bundled with the
  app rather than fetched from a font service.

## The CLI and the simulators

The CLI (`cli/src/main.ts`) is a thin shell around the same packages. `encode` writes the packet schedule to a `.potp` file, `render` writes QR frames as PNG
files, an animated GIF or Y4M video, and `decode` feeds packets or decoded images to a `Receiver`. See `docs/architecture/API.md`.

`@photon/sim` provides two test channels:

- `runTransportTrial` passes packets through a seeded loss model (random, burst, periodic, plus duplication, reordering, corruption, late start and
  interruption). No images are involved.
- `runOpticalTrial` rasterises the real QR frames, shows them on a simulated display timeline, images them with a simulated camera (pose, exposure, rolling
  shutter, blur, noise, JPEG artefacts) and decodes them with the real decoder.

The Playwright tests add a third channel: Chromium's fake camera device is fed a Y4M video rendered by the CLI, so the web receiver is exercised end to end
without hardware.

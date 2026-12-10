# PhotonTransfer

Send a file from one device to another with nothing but a screen and a camera.

The sender turns any file into an endless stream of animated QR codes. The receiver
points a camera at them and rebuilds the file byte for byte. No Wi-Fi, Bluetooth, cable,
cloud or account is involved, and after the first visit the app works with the network
switched off.

![Home page](docs/screenshots/home-light.png)

| Sending                                   | Receiving (phone)                                | Lab                                      |
| ----------------------------------------- | ------------------------------------------------ | ---------------------------------------- |
| ![Sender](docs/screenshots/send-live.png) | ![Receiver](docs/screenshots/mobile-receive.png) | ![Lab](docs/screenshots/lab-compare.png) |

> **Status.** Everything here is verified in software: unit, property, fuzz and browser
> tests, an optical simulator, and end-to-end runs in Chromium with a generated video as
> the camera. **It has not been tested with a physical phone and screen**, because none
> was available. `docs/PHYSICAL_ACCEPTANCE_TEST.md` is the procedure to do so.

## Features

- Any file type; several files travel as one ZIP.
- Missed frames do not matter: a rateless erasure code lets any frame stand in for any
  other, and the receiver can start watching at any time.
- A transfer is reported as successful only after the rebuilt file matches the sender's
  SHA-256 digest.
- Optional password protection (PBKDF2-HMAC-SHA256, AES-256-GCM) that also hides the file
  name, type and size.
- Compression when it helps, skipped when it does not.
- Three tested profiles (Compatibility, Balanced, High performance) and a custom mode.
- Installable offline PWA; no analytics, no network requests during a transfer.
- A research lab in the app: compare transports, simulate loss, inspect packets, watch
  recovery, export results.
- A command-line tool, a transport simulator, an optical simulator and a reproducible
  benchmark suite.
- A documented, versioned protocol (POTP v1) with golden test vectors.

## Quick start

Requires Node.js 22.18 or newer (developed and tested on 26.13).

```bash
npm install
```

```bash
npm run build
```

```bash
npm run preview
```

Open <http://localhost:4173>. On the same machine, `localhost` counts as a secure origin,
so the camera works.

To use a phone as the receiver, the phone must load the app over HTTPS. This serves the
production build on your local network with a self-signed certificate (the phone will
show a certificate warning that you have to accept):

```bash
npm run serve:https
```

It prints the address to open, for example `https://192.168.1.20:8443`. The network is
only needed to load the app. Once it says "Ready for offline use" you can turn the
network off on both devices.

For development with hot reload: `npm run dev` (<http://localhost:5173>).

## Using it

1. **Sender:** open _Send_, choose a file, pick a profile, press _Start transmission_.
   Use full screen and maximum brightness.
2. **Receiver:** open _Receive_, press _Start camera_, fill most of the frame with the
   code and hold steady.
3. When the receiver has enough frames it verifies the file and offers _Save file_.

The sender never knows whether the receiver has finished; it keeps going until you stop
it. See `docs/user-guide/` for positioning tips, settings, encryption and
troubleshooting.

## Command line

```bash
npm run photon -- --help
```

Examples:

```bash
node cli/src/main.ts render report.pdf -o report.gif --profile balanced
```

```bash
node cli/src/main.ts scan report.gif -o recovered/
```

```bash
node cli/src/main.ts verify report.pdf recovered/report.pdf
```

```bash
node cli/src/main.ts simulate --size 100000 --loss 0.2 --trials 20 --json
```

`encode`/`decode` work on packet files, `render` writes PNG frames, an animated GIF or an
uncompressed Y4M video (MP4/WebM if `ffmpeg` is installed), `scan` reads them back with
the real QR decoder, `inspect` explains a packet, `benchmark` runs the suite. Add `--json`
for machine-readable output. Passwords can be supplied through `PHOTON_PASSWORD`.

## How it works

```mermaid
flowchart LR
  File --> Hash[SHA-256] --> Deflate{compress?} --> AES{encrypt?} --> Blocks
  Blocks --> Code[Systematic random linear fountain] --> Packets[POTP packets, CRC-32C] --> QR[QR frames]
  QR -. screen to camera .-> Decoder[ZXing WebAssembly decoder]
  Decoder --> Validate --> Solve[Per-block Gaussian elimination] --> Reverse[decrypt, inflate] --> Check[SHA-256 match] --> Save
```

- `packages/core`: the protocol engine (packets, block plan, codes, sender, receiver,
  limits, crypto). No browser or Node APIs beyond WebCrypto.
- `packages/qr`: QR encoding, rendering, decoding, capacity tables, profiles.
- `packages/sim`: packet-channel and optical simulators, image and video containers.
- `cli`: the `photon` command.
- `apps/web`: the React PWA.
- `benchmarks`, `tests`, `test-vectors`, `test-data`, `scripts`, `docs`.

More: `docs/architecture/OVERVIEW.md`, `docs/protocol/SPECIFICATION.md`,
`docs/security/THREAT_MODEL.md`.

## Performance

All figures are from simulation; see `docs/research/RESEARCH_REPORT.md` and
`artifacts/benchmarks/SUMMARY.md` for the full tables and how they were produced.

- **Transport (exact).** At 20% random frame loss, a 100 KiB file needs a median of 1.33
  transmitted frames per source symbol with the default code, against a floor of 1.25, and
  completed in 50 of 50 trials within a budget of 1.4. Simple repetition needs 3.29.
- **Optical (simulated camera).** See the report for goodput by profile and capture
  quality. Physical results will be lower and remain to be measured.
- **Practical size.** A megabyte takes minutes, not seconds. The default limits are
  16 MiB to send and 64 MiB to receive.

## Testing

```bash
npm run test:all
```

That runs the type check, the unit, property and integration tests (Vitest), a production
build, and the browser tests (Playwright: sender, receiver with a virtual camera, offline
start, accessibility, mobile layouts). Individually:

| Command                                                     | What                                                                 |
| ----------------------------------------------------------- | -------------------------------------------------------------------- |
| `npm test`                                                  | Unit, property, simulator, CLI and golden-vector tests               |
| `npm run test:e2e`                                          | Browser tests (needs `npx playwright install chromium` once)         |
| `npm run fuzz -- --seconds 60`                              | Fuzz the parsers and the receiver                                    |
| `npm run lint`, `npm run format:check`, `npm run typecheck` | Static checks                                                        |
| `npm run licenses`                                          | Check dependency licences against the allow-list                     |
| `npm run bench`                                             | Full benchmark suite into `artifacts/benchmarks/` (about 10 minutes) |
| `npm run bench:smoke`                                       | A one-minute subset into `artifacts/tmp/`                            |

## Deployment

The build in `apps/web/dist` is a static site; host it on any HTTPS static host. There is
no backend. A `Dockerfile` that serves it with nginx is included.

## Platform notes

| Platform                                  | State                                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Chromium desktop                          | Tested automatically (sender, receiver via virtual camera, offline, install manifest)                                          |
| Chrome on Android, Safari on iOS, Firefox | Built to standard APIs (`getUserMedia`, WebAssembly, service worker); **not tested on devices**                                |
| Native or desktop packages                | Not built. The PWA installs on desktop and mobile; see `docs/architecture/TECHNOLOGY_DECISIONS.md` for why native was deferred |

## Known limitations

- No physical-device measurements yet.
- Without a password, anyone who can film the screen gets the file, and a nearby screen
  could show the receiver a different transfer. Use a password for anything sensitive.
- The whole file is held in memory on both sides.
- MP4/WebM output from the CLI needs `ffmpeg`; GIF, PNG and Y4M do not.
- A code whose corners are cut off by the edge of the camera frame does not decode at the
  denser profiles (rotation by itself is fine); keep all four corners in view.

## Licence

MIT; see `LICENSE` and `THIRD_PARTY_NOTICES.md`.

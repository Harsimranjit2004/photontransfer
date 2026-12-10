# Contributing to PhotonTransfer

## Setup

You need Node.js 22.18 or newer (CI uses Node 24) and npm.

```sh
npm install
npm run dev          # web app at http://localhost:5173
npm run photon -- --help   # the CLI
```

There is no build step for the libraries, CLI, tests, scripts or benchmarks. Node runs the `.ts` files directly by stripping the types. Only the web app is
bundled (by Vite).

Optional tools: `openssl` for `npm run serve:https`; `ffmpeg` for CLI video formats other than Y4M; Chromium for browser tests
(`npx playwright install chromium`).

## Layout

| Path            | Contents                                                                        |
| --------------- | ------------------------------------------------------------------------------- |
| `packages/core` | `@photon/core`: the protocol engine. Portable: no DOM, no Node APIs             |
| `packages/qr`   | `@photon/qr`: QR encode, raster, decode, capacity, profiles. Portable           |
| `packages/sim`  | `@photon/sim`: channel and optical simulators                                   |
| `cli`           | The `photon` command                                                            |
| `apps/web`      | The React web app and its two workers                                           |
| `tests`         | `unit/` and `fuzz/` (vitest), `e2e/` (Playwright)                               |
| `benchmarks`    | Benchmark suites                                                                |
| `scripts`       | HTTPS server, licence check, generators for golden vectors, test data and icons |
| `test-vectors`  | Golden vectors                                                                  |
| `docs`          | Architecture, security, user guide, research                                    |

Start with `docs/architecture/OVERVIEW.md`.

## Scripts

| Command                | What it does                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `npm run dev`          | Vite development server for the web app (no offline cache)                                 |
| `npm run build`        | Production build of the web app into `apps/web/dist`                                       |
| `npm run preview`      | Serves the production build at `http://localhost:4173`                                     |
| `npm run serve:https`  | Serves the production build over HTTPS on the local network with a self-signed certificate |
| `npm run photon -- …`  | Runs the CLI                                                                               |
| `npm run typecheck`    | `tsc --noEmit` for the root project and for the web app                                    |
| `npm run lint`         | ESLint                                                                                     |
| `npm run format`       | Prettier, writing changes                                                                  |
| `npm run format:check` | Prettier, check only                                                                       |
| `npm test`             | vitest: unit, integration, property and fuzz-smoke tests                                   |
| `npm run test:e2e`     | Playwright browser tests against the production build                                      |
| `npm run test:all`     | typecheck, unit tests, build, then browser tests                                           |
| `npm run fuzz`         | Long-running fuzzer (`--seconds`, `--seed`, `--target`)                                    |
| `npm run bench`        | Full benchmark suite                                                                       |
| `npm run bench:smoke`  | Short benchmark configuration used in CI                                                   |
| `npm run vectors`      | Regenerates `test-vectors/vectors.json`                                                    |
| `npm run licenses`     | Lists production dependency licences and fails on any outside the allow-list               |

## Before you open a pull request

CI runs these, and a pull request needs all of them to pass:

```sh
npm run format:check
npm run lint
npm run typecheck
npm audit --omit=dev --audit-level=high
npm run licenses
npm test
npm run build
npm run test:e2e
npm run bench:smoke
```

`npm run test:e2e` needs a build first (it starts `npm run preview`) and Chromium installed through Playwright.

## Coding conventions

These are the conventions the code actually follows. Most are enforced by the compiler, ESLint or Prettier.

### Imports carry the `.ts` extension

Relative imports name the real file: `import { crc32c } from "./crc32c.ts";`. Node's type stripping does not rewrite paths, so the extension is required.
`allowImportingTsExtensions` is on. Workspace packages are imported by name (`@photon/core`), and their `exports` point at `src/index.ts`.

Use `import type` or inline `type` for type-only imports (`verbatimModuleSyntax` is on):

```ts
import { encodeFrame, type FrameOptions } from "@photon/qr";
```

### Erasable syntax only

`erasableSyntaxOnly` is on, because the code must run after types are simply deleted. That rules out:

- `enum` (use a union of string literals, or `const` objects)
- `namespace` with runtime content
- constructor parameter properties (`constructor(private x: number)`); declare the field and assign it

### The portable packages stay portable

`packages/core/src` and `packages/qr/src` must run unchanged in browsers, Web Workers and Node. ESLint enforces this for those two directories:

- Forbidden globals: `window`, `document`, `navigator`, `localStorage`, `process`, `Buffer`
- Forbidden imports: `node:*`, `fs`, `path`

Use typed arrays, `globalThis.crypto`, `TextEncoder`/`TextDecoder` and `performance.now()`. Anything that needs a platform belongs in `cli/`, `apps/web/`,
`packages/sim/` or `scripts/`. Do not disable the rule to get round it.

### Untrusted input

Everything decoded from a QR code is hostile.

- Check every length and range before using a field, and before allocating anything sized by it.
- `Receiver.push`, `describePacket` and `base45Decode` do not throw on bad input. Parsers throw only their documented error type (`PacketError`,
  `DecompressionError`).
- Receiver memory must be bounded by limits known at construction.
- A file is returned only after its SHA-256 digest has been verified.
- No custom cryptography. Use WebCrypto through `packages/core/src/crypto.ts`.

### Wire-format determinism

Anything that affects bytes on the wire (packet layout, the PRNG, coefficient generation, the block plan, the frame schedule) must be reproducible by an
independent implementation. Use 32-bit integer arithmetic (`Math.imul`, `>>> 0`). If you change any of it, the golden vectors change, and that is a protocol
change that needs to be reflected in `docs/protocol/`.

### Style

- Prettier with a 160-column print width and trailing commas. Run `npm run format`.
- `===` always. Unused variables are errors unless prefixed with `_`.
- Non-null assertions (`!`) are allowed and common for indexed typed-array access.
- Short doc comments on exported functions that say what a caller needs to know.
- Errors are classes that set `this.name`; user-facing messages are plain sentences.
- In the web app, heavy work goes in a worker and messages are typed in `apps/web/src/workers/protocol.ts`.
- User-interface text is plain and honest: say what is an estimate, and never claim the sender knows what the receiver got.

## Tests

Add or update tests with every behaviour change.

| Kind                 | Where                         | Expectation                                                                                                |
| -------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Unit and integration | `tests/unit/*.test.ts`        | New protocol behaviour, limits and error cases each have a test                                            |
| Property             | `tests/unit/property.test.ts` | Round-trip invariants hold for arbitrary inputs (fast-check)                                               |
| Fuzz                 | `tests/fuzz/targets.ts`       | Any new parser of untrusted bytes gets a target. `npm test` runs a short smoke; `npm run fuzz` runs longer |
| Golden vectors       | `tests/unit/vectors.test.ts`  | Fails if `test-vectors/vectors.json` is out of date                                                        |
| Browser              | `tests/e2e/*.spec.ts`         | User-visible flows, offline behaviour, accessibility (axe), mobile layout, virtual-camera reception        |

The browser tests use Chromium's fake camera, fed by Y4M video that `tests/e2e/global-setup.ts` renders with the CLI into `artifacts/tmp/e2e`. That is a
virtual camera. Do not describe results from it, or from the simulators, as physical-device results. No physical-device testing has been done for this
project; if you do some, record the devices, distance, lighting and settings alongside the numbers.

Tests are seeded and should stay deterministic. If you use randomness, take it from `Rng` in `@photon/core` with a fixed seed.

## Regenerating the golden vectors

`test-vectors/vectors.json` holds values an independent implementation must reproduce: PRNG outputs, coefficient vectors, CRC and capacity values, complete
packet sequences for each transport, encrypted and compressed examples, and invalid packets with their expected errors.

```sh
npm run vectors      # runs node scripts/gen-test-vectors.ts
npm test             # vectors.test.ts confirms the file matches the implementation
```

Only regenerate when you intend to change the wire format. A diff in this file means existing senders and receivers may no longer interoperate; explain it
in the pull request and update the protocol documents and `CHANGELOG.md`.

## Running benchmarks

```sh
npm run bench:smoke                               # about a minute; writes to artifacts/tmp/bench-smoke
npm run bench                                     # full run; writes to artifacts/benchmarks
node benchmarks/run-all.ts --skip optical         # skip a suite: transport, micro or optical
node benchmarks/run-all.ts --summary-only         # rebuild SUMMARY.md from saved tables
```

The full run takes a long time and is sensitive to other load on the machine, because the transport and micro suites measure wall-clock time. Run it on an
otherwise idle machine and do not run tests or builds alongside it. Results are CSV and JSON tables, SVG charts and `artifacts/benchmarks/SUMMARY.md`, which
records the machine and library versions.

When quoting results, say which kind they are: theoretical capacity, transport-only simulation, software optical simulation, or virtual-camera run. Do not
put new performance numbers in the documentation by hand; refer to `artifacts/benchmarks/SUMMARY.md` and `docs/research/RESEARCH_REPORT.md`.

## Dependencies

Keep them few. A new production dependency must have a licence on the allow-list in `scripts/check-licenses.ts`, must be added to
`THIRD_PARTY_NOTICES.md`, and must not make network requests. The portable packages should not gain dependencies that need a DOM or Node.

## Security issues

Read `docs/security/THREAT_MODEL.md` first; it lists known gaps. If you find something that is not listed, report it privately to the maintainers rather
than in a public issue, with steps to reproduce.

## Licence

By contributing you agree that your contribution is licensed under the MIT licence in `LICENSE`.

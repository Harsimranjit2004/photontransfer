# Third-party notices

PhotonTransfer is released under the MIT licence (see `LICENSE`). It depends on the third-party software listed here. Each component remains under its own
licence; the licence texts are in the corresponding package directories under `node_modules/` after `npm install`.

## Production dependencies

This list is the output of `node scripts/check-licenses.ts` (also available as `npm run licenses`) at version 0.1.0. The script walks the installed
production dependency tree and fails if any licence is outside its allow-list (MIT, ISC, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD, OFL-1.1, CC0-1.0,
BlueOak-1.0.0, Unlicense). It runs in CI.

| Package                                | Version | Licence      | Used for                                                        |
| -------------------------------------- | ------- | ------------ | --------------------------------------------------------------- |
| `@fontsource-variable/instrument-sans` | 5.3.1   | OFL-1.1      | User-interface typeface (Instrument Sans), bundled with the app |
| `@fontsource/ibm-plex-mono`            | 5.3.2   | OFL-1.1      | Monospace typeface (IBM Plex Mono), bundled with the app        |
| `@types/emscripten`                    | 1.41.6  | MIT          | Type declarations required by zxing-wasm; no runtime code       |
| `fflate`                               | 0.8.4   | MIT          | DEFLATE compression and ZIP bundling                            |
| `jpeg-js`                              | 0.4.4   | BSD-3-Clause | JPEG artefacts in the optical simulator                         |
| `pngjs`                                | 7.0.0   | MIT          | PNG frame files in the CLI and simulator                        |
| `qrcode-generator`                     | 2.0.4   | MIT          | QR code generation                                              |
| `react`                                | 19.3.1  | MIT          | Web user interface                                              |
| `react-dom`                            | 19.3.1  | MIT          | Web user interface                                              |
| `scheduler`                            | 0.28.0  | MIT          | Dependency of react-dom                                         |
| `zxing-wasm`                           | 3.1.8   | MIT          | QR code decoding (see below)                                    |

Eleven production dependencies, none outside the allow-list.

### zxing-wasm and ZXing-C++

`zxing-wasm` is MIT-licensed, but the WebAssembly binary it ships is a build of **ZXing-C++**, which is licensed under the **Apache License 2.0**, together
with an Apache-2.0 C++ wrapper. PhotonTransfer imports only the reader build (`zxing-wasm/reader`) and redistributes that `.wasm` file unmodified as part of
the built web app. The zxing-wasm documentation also lists the zint library (BSD-3-Clause) among its sources; zint provides barcode writing, which
PhotonTransfer does not use.

- ZXing-C++: <https://github.com/zxing-cpp/zxing-cpp>
- zxing-wasm: <https://github.com/Sec-ant/zxing-wasm>

### Fonts

The web app bundles two typefaces, both under the **SIL Open Font License 1.1**:

- **Instrument Sans**, through `@fontsource-variable/instrument-sans`
- **IBM Plex Mono**, through `@fontsource/ibm-plex-mono`

The font files are served from the app's own origin. They are not fetched from a font service.

### Standards

"QR Code" is a registered trademark of DENSO WAVE INCORPORATED. The QR capacity tables in `packages/qr/src/capacity.ts` are the block-structure parameters
of ISO/IEC 18004. Base45 follows RFC 9285, DEFLATE follows RFC 1951, and CRC-32C uses the Castagnoli polynomial. The mixing function in
`packages/core/src/prng.ts` is the public-domain MurmurHash3 32-bit finaliser.

## Development-time tools

These are used to build, check and test the project. They are not part of the built app or of the library packages.

| Tool                                                              | Licence    | Used for                                  |
| ----------------------------------------------------------------- | ---------- | ----------------------------------------- |
| TypeScript                                                        | Apache-2.0 | Type checking                             |
| Vite, `@vitejs/plugin-react`                                      | MIT        | Building the web app                      |
| ESLint, `@eslint/js`, typescript-eslint                           | MIT        | Linting                                   |
| Prettier                                                          | MIT        | Formatting                                |
| vitest                                                            | MIT        | Unit, property and fuzz-smoke test runner |
| fast-check                                                        | MIT        | Property-based testing                    |
| Playwright (`@playwright/test`)                                   | Apache-2.0 | Browser tests                             |
| `@axe-core/playwright` (axe-core)                                 | MPL-2.0    | Accessibility checks in browser tests     |
| `@types/node`, `@types/react`, `@types/react-dom`, `@types/pngjs` | MIT        | Type declarations                         |

axe-core is under the Mozilla Public License 2.0. It is used only while running tests and is not distributed with PhotonTransfer.

Optional external programs, not bundled: `openssl` (used by `scripts/serve-https.ts` to create a local certificate) and `ffmpeg` (used by the CLI only for
video formats other than Y4M). The `Dockerfile` builds on the `node:24-alpine` and `nginx:1.29-alpine` images.

## No copied code

`docs/research/EXISTING_IMPLEMENTATIONS.md` surveys other projects that transfer data over animated QR codes and related libraries. That survey informed the
design. **No source code was copied from any of the surveyed projects.** The only third-party code in PhotonTransfer is the set of packages listed above,
used through their published interfaces.

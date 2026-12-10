# Threat model

This document describes what PhotonTransfer protects, against whom, and where the protection stops. Every mitigation listed here was checked against the
source at version 0.1.0; file references are given so the claims can be re-checked. Things that are not protected are stated as plainly as the things that
are. The last section lists known gaps.

No part of this has been validated on physical devices. The tests that exercise these mitigations are unit, property and fuzz tests, plus browser tests with
Chromium's virtual camera.

## System in one paragraph

A sender shows a sequence of QR codes on a screen. A receiver points a camera at them, decodes the codes into packets, reassembles the file, optionally
decrypts and decompresses it, checks its SHA-256 digest, and offers it to the user to save. The link is one-way: the receiver never sends anything back to
the sender. There is no server and no network traffic. The app itself is a set of static files cached by a service worker.

## Assets

| Asset                          | Why it matters                                                          |
| ------------------------------ | ----------------------------------------------------------------------- |
| File contents                  | May be confidential                                                     |
| File metadata                  | Name, type, exact size and digest can be sensitive in themselves        |
| The password                   | Protects contents and metadata of an encrypted transfer                 |
| Integrity of the received file | The receiver should get what the sender sent, or nothing                |
| The receiving device           | Memory, CPU and storage; the file system the file is saved into         |
| The camera feed                | Shows the receiver's surroundings                                       |
| Usage information              | That a transfer happened, when, and of what; the optional local history |
| The app code                   | Whoever controls the code controls all of the above                     |

## Actors

| Actor                       | Capabilities assumed                                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Sender, receiver            | Honest users of their own devices                                                                                          |
| Passive observer            | Can see or record the sender's screen: a bystander's phone, CCTV, a reflection, screen-recording software on the sender    |
| Active optical attacker     | Can put QR codes in front of the receiver's camera (a second screen in view), or supply a recording that the user plays in |
| Malicious sender            | Controls every byte the receiver decodes                                                                                   |
| Hosting or network attacker | Can alter the app's files when they are first downloaded or updated                                                        |
| Dependency author           | Can ship malicious code in a package the app uses                                                                          |

## Trust boundaries

```mermaid
flowchart LR
  subgraph S["Sender device (trusted by the sender)"]
    SF["File"] --> SE["Sender engine"] --> SC["Screen"]
  end
  SC -. "light: broadcast, unauthenticated, one-way" .-> RC
  subgraph R["Receiver device (trusted by the receiver)"]
    RC["Camera"] --> RD["QR decoder (WebAssembly)"] --> RP["Packet parser and receiver<br/>(treats all input as hostile)"] --> RV["Decrypt, inflate, SHA-256"] --> RS["Save dialog"]
  end
  RS --> FS["File system and other apps"]
  H["Static host"] -- "app code, first load and updates" --> S
  H --> R
```

1. **Screen to camera.** Everything on the screen is visible to anyone with a line of sight, and anything in the camera's view is input. This boundary has
   no confidentiality and no authentication unless a password is used.
2. **Decoder output to protocol engine.** Bytes from the QR decoder are untrusted. `parsePacket` and `Receiver.push` validate before use.
3. **Verified file to the file system.** The app hands bytes and a suggested name to the browser's save mechanism. What happens after the user opens the
   file is outside the app.
4. **Host to browser.** The app is code served by a web host. The first load and each update trust that host and the TLS connection to it.

## Confidentiality of the optical channel

**An unencrypted transfer is public to anyone who can see the screen.** The optical channel is a broadcast. A person who films the sender's screen for the
duration of the transfer has everything the intended receiver has and can reconstruct the file with this software. This includes cameras the sender is not
aware of. The fountain code makes this easier, not harder: an observer does not need to see every frame.

The app says so where the decision is made. The Send page shows "Without a password, anyone whose camera can see your screen can copy the file" before
starting and "Not encrypted: any camera that can see this screen can copy the file" while transmitting (`apps/web/src/pages/Send.tsx`).

**With a password**, contents and the metadata block (file name, MIME type, original size, SHA-256 digest) are encrypted with AES-256-GCM
(`packages/core/src/sender.ts`, `crypto.ts`). An observer who records the screen holds the ciphertext, the salt and the iteration count, and can guess
passwords offline at leisure. Each guess costs one PBKDF2-HMAC-SHA256 computation (600,000 iterations by default) and one small AES-GCM decryption of the
metadata block, which immediately confirms a correct guess. Nothing else limits the attack: not the receiver, not time, not the number of attempts.
Security therefore rests on the password being hard to guess. PBKDF2 is not memory-hard, so guessing parallelises well on GPUs.

A recording stays decryptable for as long as the password is secret. There is no forward secrecy. Do not reuse a transfer password for anything else, and
tell the receiver the password by some other means than the screen.

### What stays visible when encrypted

These are sent in the clear in every transfer, and are needed by the receiver before it has the password:

- Session id, flags (compressed, encrypted, bundle of several files), transport, symbol size, block size
- Transfer length: the size of the data after compression, plus 16 bytes. This reveals the approximate size of the file and, compared with other
  knowledge, how compressible it is
- KDF identifier, iteration count and salt
- The block number and symbol id of every packet, the QR version, the frame rate, and when and for how long the transmission ran

Hidden by encryption: file name, MIME type, exact original size, SHA-256 digest, and the contents (`tests/unit/security.test.ts`, "hides the file name, type,
digest and contents from observers").

## Integrity and authenticity

There are three checks, and they protect against different things.

| Check                        | Covers                                                            | Protects against                                       | Does not protect against                  |
| ---------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------- |
| CRC-32C on every packet      | The packet                                                        | Misread QR codes, accidental damage                    | Any deliberate forgery                    |
| SHA-256 of the original file | The reconstructed file                                            | Decoding errors, corrupted or injected data packets    | A forged manifest (it carries the digest) |
| AES-256-GCM (encrypted only) | Metadata and payload, plus the manifest header as associated data | Forgery or modification by anyone without the password | Anyone who knows the password             |

`Receiver.finalize()` returns a file only after the digest matches; on any failure it throws `IntegrityError`, the receiver enters the `failed` state and no
bytes are returned (`packages/core/src/receiver.ts`).

### Unencrypted transfers: what "verified" means

In an unencrypted transfer the manifest is not authenticated. It is protected by a CRC only, and it is the manifest that carries the SHA-256 digest. The
receiver adopts the first valid manifest it sees and from then on accepts data only for that session id (`receiver.ts`, `push` and `adopt`).

"SHA-256 verified" in the user interface therefore means exactly this: _the file that was reconstructed matches the manifest that was received_. It protects
against accidents and against someone who can only inject data packets. It does not prove where the manifest came from.

Precisely, for an unencrypted transfer:

- **Protected.** If the genuine manifest has been adopted, forged or corrupted data packets cannot cause a different file to be accepted. They either fail
  validation, are ignored, or poison the decoder so that the final digest check fails. The result is a failed transfer, never a silently altered file
  (`tests/unit/transfer.test.ts`, "fails closed if recovered data is wrong").
- **Protected.** A different manifest that reuses the active session id is rejected as a conflict and does not replace the adopted one
  (`tests/unit/receiver.test.ts`, "rejects a conflicting manifest").
- **Not protected.** An attacker whose codes reach the camera before the genuine manifest does can have their own manifest adopted, under a new session id or
  under the genuine one. The receiver then reconstructs and "verifies" the attacker's file. If the forged manifest declares a different symbol size, the
  genuine data packets are rejected for having the wrong length and do not even disturb the attacker's transfer. The only signals to the user are the file
  name and size shown during reception, and the notice "Another transmission is also in view" when packets from a second session are seen.
- **Not protected.** There is no sender identity of any kind. A receiver cannot tell which screen a transmission came from.

This requires the attacker to place a display in the camera's field of view (the receiver decodes up to two codes per frame), or to get the user to play a
recording. It is not a remote attack, but it is a real limit of the unencrypted mode.

### Encrypted transfers

With a password, the metadata block and the payload are each sealed with AES-256-GCM. The associated data is the manifest header: session id, flags,
transport, compression id, symbol size, block size, transfer length, KDF id, iterations and salt (`manifestAad` in `packet.ts`). Changing any of those fields
makes authentication fail (`tests/unit/security.test.ts`, "binds metadata to the manifest header").

Consequently an attacker who does not know the password cannot make the receiver accept any file, altered or substituted, as the result of an encrypted
transfer. What such an attacker can still do:

- **Deny service.** Show a forged manifest first, so every password appears wrong; or inject data packets, so the final decryption fails with "decryption
  failed: the received data is corrupt or was tampered with". No file is produced. The receiver cannot identify which packet was bad and has to start again.
- **Downgrade to unencrypted.** Show an unencrypted transmission instead. The receiver has no setting that requires encryption, so it will receive that
  transmission as an ordinary unencrypted one. The user sees no password prompt and no "Encrypted transfer" label; noticing that is up to the user.

Anyone who knows the password can produce a valid transfer. The password authenticates "someone who knows the password", not a particular sender.

Extensions in the manifest are not covered by the associated data. Version 0.1.0 defines none, and unknown critical extensions cause the manifest to be
rejected.

## Nonce and key handling

- A fresh 16-byte salt is drawn from `crypto.getRandomValues` for every `createSender` call, so every transfer has its own key even with the same password
  (`sender.ts`; `tests/unit/security.test.ts`, "uses a fresh salt, key and session for every transfer").
- Each key encrypts exactly two messages, with two fixed, distinct 96-bit nonces: `...01` for the metadata and `...02` for the payload (`crypto.ts`). A
  nonce is never reused under a key as long as the salt is fresh.
- The largest payload a receiver accepts by default (64 MiB) is far below the AES-GCM single-message limit.
- Passwords are normalised with NFKC before key derivation so the same password typed on different keyboards derives the same key.
- The key is a non-extractable `CryptoKey`. It lives in the worker's memory for the life of the transfer.
- If the metadata authenticates under the password but cannot be decoded, `unlock` fails the session with `IntegrityError` instead of leaving it in a
  half-unlocked state.
- Manifests with a KDF iteration count outside 100,000 to 10,000,000, an unknown KDF id or a salt of the wrong length are rejected by the parser. The lower
  bound means a receiver never accepts a transfer whose key was stretched less than that; the upper bound limits how long a hostile manifest can make one
  password attempt take.

`SenderOptions.salt` exists so the golden test vectors are reproducible; the source carries a warning against any other use. Using a fixed salt with the same password for two different files would reuse a key
and nonce pair, which breaks both confidentiality and authenticity in GCM. The CLI and the web app do not expose this option.

## A malicious sender attacking the receiver

The receiver treats everything it decodes as hostile. The relevant code is `packages/core/src/packet.ts`, `receiver.ts`, `decoders.ts`, `compress.ts`,
`filename.ts` and `limits.ts`.

| Threat                                                          | Mitigation in the code                                                                                                                                                                                                                                                                                                                                                                                    | Residual risk                                                                                                                                                                         |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Malformed or truncated packets                                  | `parsePacket` checks minimum length, magic, version, CRC, every length field against the packet end, and every manifest field against its allowed range. `Receiver.push` catches parser errors and returns `rejected`. Fuzz targets in `tests/fuzz`                                                                                                                                                       | Bugs in the QR decoder itself are confined to the WebAssembly sandbox in a worker, but are otherwise outside this code                                                                |
| Unknown flags, transports, compression ids, critical extensions | Rejected by `validateManifestFields` and the extension loop                                                                                                                                                                                                                                                                                                                                               | None known                                                                                                                                                                            |
| Oversized transfer                                              | `adopt` rejects a manifest whose transfer length exceeds `maxTransferBytes` (default 64 MiB) before allocating anything; the UI explains why the transmission is ignored. MANIFEST packets larger than 4112 bytes are rejected by the parser (`limit`)                                                                                                                                                    | Bounded                                                                                                                                                                               |
| Decoder memory exhaustion (many large blocks of tiny symbols)   | `adopt` builds the block plan from the manifest and sums what every block decoder would need: symbol storage rounded up to 4 bytes per symbol, a K x K bit matrix, and bookkeeping. If the total exceeds `maxDecoderBytes` (default: four times `maxTransferBytes`, with a floor of 32 MiB) the manifest is rejected as `over-limit` and nothing is allocated. Tested in `tests/unit/security.test.ts`    | Up to the ceiling (256 MiB with default limits) can be committed to one session. The web receiver uses the default rule, so the ceiling scales with the receive limit set in Settings |
| Oversized declared file                                         | `checkMeta` rejects a declared original size above `maxFileBytes` (default 256 MiB), and for uncompressed transfers requires it to equal the transfer length. Checked at adoption, or at `unlock` when the metadata is encrypted                                                                                                                                                                          | A small compressed transfer can still make the receiver allocate up to `maxFileBytes` once, at finalisation                                                                           |
| Decompression bomb                                              | `inflateExact` writes into a buffer of exactly the declared size and checks the running output length in the streaming callback. Output beyond the declared size stops inflation and fails the transfer; so does output that is too short                                                                                                                                                                 | Bounded by `maxFileBytes`                                                                                                                                                             |
| Flooding before a manifest                                      | At most `maxSessions` (4) sessions are buffered, each up to `maxPendingPackets` (4096) and `maxPendingBytes` (8 MiB); further packets are rejected as `overflow`                                                                                                                                                                                                                                          | About 32 MiB can be held before any manifest is seen                                                                                                                                  |
| Many session ids                                                | The set of other session ids seen is capped at 64 entries                                                                                                                                                                                                                                                                                                                                                 | None known                                                                                                                                                                            |
| Endless stream of repair symbols                                | Each block decoder allocates once and never grows. The set of seen symbol ids is capped (4K + 1024 per block). The peeling decoder caps pending symbols (3K + 64). Packets for a solved block or a finished transfer are counted and dropped                                                                                                                                                              | CPU time: a hostile stream can keep the decoder busy                                                                                                                                  |
| Data that does not fit the session                              | Wrong payload length, block number out of range, or a repair symbol id on the sequential transport are rejected (`bad-length`, `bad-block`, `bad-esi`)                                                                                                                                                                                                                                                    | None known                                                                                                                                                                            |
| Expensive key derivation                                        | Iteration count capped at 10,000,000 by the parser                                                                                                                                                                                                                                                                                                                                                        | One password attempt against a hostile manifest can take several seconds                                                                                                              |
| Hostile file names                                              | `sanitizeFilename` keeps only the last path component, removes control characters and bidirectional override characters, replaces `< > : " \| ? *`, strips leading and trailing dots and spaces, prefixes Windows device names (`CON`, `NUL`, `COM1`...), limits the length to 120 UTF-8 bytes, and falls back to `photon-file.bin`. Applied by the sender, and again by the receiver to whatever arrives | The extension is preserved. A file can be named `invoice.pdf.exe` or `page.html`; the name is safe as a path, not as a promise about content                                          |
| Hostile MIME types                                              | `sanitizeMime` accepts only a conservative `type/subtype` pattern and otherwise substitutes `application/octet-stream`                                                                                                                                                                                                                                                                                    | The MIME type is the sender's claim and is not checked against the content                                                                                                            |
| Malicious file content                                          | The app never opens, previews, renders or executes a received file. The web app offers it through the browser's save dialog or a download link (`lib/save.ts`). The CLI writes it to the output directory and does not overwrite an existing file unless `--force` is given                                                                                                                               | The content is whatever the sender chose. Opening it is the user's decision; the completion screen says "Only open files from senders you trust"                                      |
| Path traversal in the CLI                                       | The output path is the output directory joined with the sanitised single-component name                                                                                                                                                                                                                                                                                                                   | None known                                                                                                                                                                            |
| Hostile recordings given to the CLI                             | The Y4M parser bounds dimensions and frame offsets (and is a fuzz target). Other video formats are passed to `ffmpeg` with an argument array, no shell                                                                                                                                                                                                                                                    | `ffmpeg`'s own attack surface when decoding untrusted video                                                                                                                           |

## Session collisions and a second screen

Session ids are 32 random bits. Two honest senders in view at once are handled: the receiver binds to the first manifest it adopts, counts packets from the
other session as `foreign`, and shows a notice. If two honest senders happened to choose the same id, the second manifest would be rejected as a conflict and
its data packets would either be rejected for length or corrupt the decode, ending in a failed digest check rather than a wrong file.

A deliberate second screen is the active optical attacker described under "Integrity and authenticity": denial of service in all modes, and substitution in
the unencrypted mode.

`ReceiverOptions.sessionId` can pin a receiver to one session id. The web app does not use it, because the receiver has no trustworthy way to learn the id
in advance.

## Privacy

| Concern                 | What the code does                                                                                                                                                                                                                                                                                                    | Residual                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Network requests        | The app makes none after it has loaded. There is no backend, no analytics and no third-party script. Fonts are bundled. A browser test asserts that visiting every page causes no request to another origin (`tests/e2e/app.spec.ts`, "no request leaves the origin")                                                 | The static host sees the requests for the app's own files on first load and on updates |
| Content-Security-Policy | `apps/web/index.html` sets `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self'`, `font-src 'self'`, `worker-src 'self' blob:`, `img-src 'self' data: blob:`, `media-src 'self' blob:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`, `style-src 'self' 'unsafe-inline'` | Delivered as a `<meta>` tag, with inline styles allowed; see known gaps                |
| Response headers        | The nginx configuration in the `Dockerfile` and `scripts/serve-https.ts` send `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `Permissions-Policy: camera=(self), microphone=(), geolocation=()`                                                                       | Only these two servers. Another static host sends whatever it is configured to send    |
| Camera                  | Frames go from the `<video>` element to the worker and are discarded after decoding. Nothing is recorded or stored. The camera is stopped when the transfer completes, fails or is cancelled, and when the page is left                                                                                               | The browser's own camera permission and indicator apply                                |
| Files                   | Read into memory on the device. A received file is held in memory until saved, and discarded when the user starts another transfer or leaves the page                                                                                                                                                                 | Memory contents are not wiped                                                          |
| Passwords               | Held in page and worker memory only. Not written to `localStorage`. The receive page clears its password field when a new scan starts. The CLI reads the password from `--password` or from the `PHOTON_PASSWORD` environment variable                                                                                | `--password` on the command line is visible in the process list; see known gaps        |
| Settings                | `localStorage` key `photon.settings.v1`. Preferences only                                                                                                                                                                                                                                                             | Readable by anything running in the same origin                                        |
| Transfer history        | Off by default. When enabled in Settings, `localStorage` key `photon.history.v1` keeps up to 50 entries: direction, file name, size, duration, time, and whether it verified. Never contents. Switching the option off deletes the stored entries                                                                     | File names can be sensitive while the option is on                                     |
| Offline cache           | Cache Storage holds the app's own files only                                                                                                                                                                                                                                                                          | None known                                                                             |

To clear local data: Settings, Privacy, **Clear history** removes the history, and so does switching the history option off. Settings, Offline use, **Restore default settings** resets preferences and
**Remove offline copy** deletes the cached app and unregisters the service worker. Clearing the site's data in the browser removes all three.

## The app code and its supply chain

Runtime dependencies (from `node scripts/check-licenses.ts`): `fflate`, `qrcode-generator`, `zxing-wasm`, `react`, `react-dom`, `scheduler`,
`@fontsource-variable/instrument-sans`, `@fontsource/ibm-plex-mono`, `jpeg-js`, `pngjs`, and `@types/emscripten` (types only). `jpeg-js` and `pngjs` are used
by the simulator and CLI, not by the transfer path.

| Threat                                | Mitigation                                                                                                                                                  | Residual                                                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Vulnerable dependency                 | CI runs `npm audit --omit=dev --audit-level=high` on every push and pull request (`.github/workflows/ci.yml`)                                               | Only known, published advisories at high severity or above; development dependencies are not audited by this step                               |
| Dependency drift                      | `package-lock.json` is committed and CI installs with `npm ci`. Every dependency is declared with a version range                                           | Caret ranges allow minor updates when the lockfile is regenerated                                                                               |
| Unacceptable licences                 | `scripts/check-licenses.ts` fails if any production dependency is outside an allow-list; run in CI                                                          | Reads the `license` field of each package; does not inspect file contents                                                                       |
| Malicious dependency code             | Small dependency set; the protocol core has one runtime dependency. The CSP blocks connections to other origins, which limits exfiltration from the web app | A malicious dependency would run with the app's full privileges on the device                                                                   |
| Prebuilt WebAssembly                  | The ZXing-C++ binary comes prebuilt inside `zxing-wasm`; it is not built from source here                                                                   | Trust in that package's build                                                                                                                   |
| Tampered app on first load            | The app must be served over HTTPS (or localhost) for the camera and service worker to work at all                                                           | Trust on first use of the host. After that the cached copy is used until the host serves a new build                                            |
| `serve:https` self-signed certificate | The key is generated locally and kept in `.cert/`, which is excluded from git and from the Docker build context                                             | Users are told to accept a certificate warning. Someone on the same network could intercept that first connection. Use it on networks you trust |
| CI pipeline                           | Workflow permissions are `contents: read`                                                                                                                   | GitHub Actions are referenced by version tag, not by commit hash                                                                                |

## Out of scope

- A compromised sending or receiving device, operating system, or browser, and malicious browser extensions. Any of these can read the file, the password
  and the camera directly.
- A host that deliberately serves a modified app.
- Screen-recording or remote-desktop software running on the sender's device. It is a passive observer with a perfect view.
- Coercion of either user, and anything the receiver does with the file after saving it.
- Availability against someone who blocks the camera's view or dazzles it.
- Traffic analysis beyond what is listed under "What stays visible when encrypted".

## Known gaps

These are limitations of version 0.1.0. They are listed so that nobody relies on protection that is not there.

1. **No origin authentication without a password.** As described above, an unencrypted transfer can be substituted by an attacker whose codes the camera
   sees first (the first manifest wins), and the result is still labelled "SHA-256 verified".
2. **The receiver cannot require encryption.** There is no setting that refuses unencrypted transmissions, so an encrypted transfer can be replaced by an
   unencrypted one if the user does not notice the missing password prompt.
3. **Password guessing is limited only by PBKDF2 and password strength.** PBKDF2 is not memory-hard. The app does not enforce any password strength; it
   only shows a warning for passwords shorter than 8 characters.
4. **Fixed-salt option.** `SenderOptions.salt` would allow key and nonce reuse if misused. It is meant for test vectors only. It carries a warning comment
   but nothing in the code prevents the misuse.
5. **CSP is delivered by `<meta>` only, and allows inline styles.** `frame-ancestors` cannot be set from a `<meta>` tag. The two bundled servers compensate
   with an `X-Frame-Options: DENY` header (see "Privacy"), but a third-party static host will not send it unless configured to. `style-src` includes
   `'unsafe-inline'`.
6. **CLI password on the command line.** `--password` is visible in the process list and may be stored in shell history. Use the `PHOTON_PASSWORD`
   environment variable instead. There is no interactive prompt.
7. **No replay protection.** A recorded transmission can be replayed to any receiver at any later time. This follows from the one-way design.
8. **The Lab runs on the main thread.** Large simulations can make the page unresponsive while they run. This affects only the Lab, not transfers.
9. **No physical-device validation.** Behaviour with real cameras, including how easily a second screen can be introduced into view, has not been tested.

### Closed since the first draft of this document

- **Decoder memory.** Earlier, `Receiver.adopt` checked only the transfer length, so a hostile manifest inside `maxTransferBytes` could describe thousands of
  maximum-size blocks of one-byte symbols and make the receiver allocate far more than its limits. `adopt` now computes the decoders' working memory from
  the manifest and rejects it above `maxDecoderBytes` before allocating anything (`packages/core/src/receiver.ts`; tests in `tests/unit/security.test.ts`).
- **Receive limit label.** The setting is now labelled "Largest transmission to accept (MiB)" and its hint states the fourfold expansion ceiling.
- **History.** Switching the history option off now deletes the stored entries.
- **Server headers.** The nginx configuration and `scripts/serve-https.ts` now send `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and
  `Permissions-Policy`.

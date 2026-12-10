# PhotonTransfer: Engineering Research Report

Offline file transfer from a screen to a camera with animated standard QR codes.

Version 0.1.0, 10 December 2026.

> **How to read the numbers in this report.** No physical camera was available to this
> project. Every optical result below is either a *software simulation* (real QR encoder,
> simulated display and camera, real QR decoder) or a *virtual-camera run* (the web
> application in Chromium, fed a generated video as its camera). Results about the transport
> code are exact simulations of the protocol and do not depend on optics. Nothing here is a
> measurement of a phone pointed at a screen. Section 9 says what that leaves open.

## 1. Problem statement

Two devices are side by side. One holds a file, the other needs it. There is no shared
network, no cable, no pairing, and no willingness to route the file through a third
party. Every phone has a camera and every device has a screen. Can the screen show the
file and the camera read it, reliably, for arbitrary binary files, using nothing that is
not already on both devices?

The requirements that shape the design:

- **One way.** The sender cannot see the receiver. There are no acknowledgements and no
  retransmission requests.
- **Lossy.** The camera misses frames, catches two frames blended together, and may start
  watching late.
- **Exact.** The received file must equal the original byte for byte, and the receiver must
  know that it does before offering it to the user.
- **Standard symbols.** Ordinary QR codes, so that any conforming decoder can read a frame
  and so that the protocol can be reimplemented without custom image processing.
- **Offline and private.** A static web application that works from cache, sends nothing
  anywhere, and needs no account.

## 2. Prior work

A full review is in `LITERATURE_REVIEW.md` and a survey of 18 tools and libraries in
`EXISTING_IMPLEMENTATIONS.md`; sources and their verification status are in
`REFERENCES.md`. The points that shaped this design:

- **The channel can carry far more than a QR stream uses.** Capacity analyses put a
  screen-camera link in the megabits per second. Systems that approach this use custom
  colour barcodes or OFDM and tightly controlled geometry. Standard QR codes trade most of
  that capacity for robustness and universality.
- **Frame mixing is the characteristic impairment.** A rolling-shutter sensor exposing
  while the display changes records parts of two frames. The classic remedy is to capture
  at twice the display rate; systems with inter-frame coding relax this.
- **Fountain codes fit a one-way lossy channel.** The receiver needs any sufficiently large
  set of packets, not particular ones. Most open-source QR tools use an LT code with a
  peeling decoder.
- **Published rates are not comparable.** Raw rate, goodput and best-run figures are mixed,
  and secondary sources contradict primary ones by an order of magnitude. The only
  parameter sweep for standard QR found is a blog post with one phone and one monitor,
  reporting a best run of 13 KB in about half a second and typical expectations of 1 to 2
  KB/s without coding.
- **Binary payloads are a practical trap.** The browser `BarcodeDetector` API returns text.
  Tools either pay 33% for Base64 or use a WebAssembly decoder that exposes raw bytes.

What prior work does not provide (see `RESEARCH_GAPS.md`): a reproducible benchmark for
standard-QR streaming, a measured comparison of erasure codes at the block sizes such
transfers actually have, guidance on frame rates for all-or-nothing frames behind a
fountain code, or an interoperable specification with test vectors.

## 3. Architecture

```mermaid
flowchart LR
  subgraph Sender
    F[File] --> H[SHA-256]
    H --> C{Compress?}
    C --> E{Encrypt?}
    E --> B[Blocks and symbols]
    B --> X[Fountain encoder]
    X --> P[POTP packets + CRC-32C]
    P --> Q[QR encoder]
    Q --> D[Display schedule]
  end
  D -. light .-> Cam
  subgraph Receiver
    Cam[Camera frames] --> BP[Backpressure: newest frame only]
    BP --> Z[QR decoder, WebAssembly]
    Z --> V[Packet validation]
    V --> S[Session and limits]
    S --> G[Block decoders]
    G --> R[Reassembly]
    R --> DE[Decrypt] --> IN[Inflate] --> SH[SHA-256 check] --> SV[Save]
  end
```

The code is one TypeScript workspace:

| Package | Role | Platform APIs used |
| --- | --- | --- |
| `@photon/core` | Protocol engine: packets, block plan, erasure codes, sender, receiver, limits, encryption, compression | WebCrypto only (identical in browsers and Node) |
| `@photon/qr` | QR encoding, rasterisation, decoding through ZXing-C++ in WebAssembly, capacity tables, profiles | none |
| `@photon/sim` | Packet-channel simulator, optical simulator (camera model), video and image containers | none in the browser-safe subset |
| `cli` | `photon` command: encode, render, decode/scan, inspect, simulate, benchmark, verify | Node |
| `apps/web` | The product: sender, receiver, lab, settings, help; installable PWA | DOM, camera, workers |

The same protocol code runs in the browser, in the command-line tool, in the simulators
and in the tests. Technology choices and their reasons are in
`docs/architecture/TECHNOLOGY_DECISIONS.md`.

## 4. Protocol design (POTP version 1)

The normative description is `docs/protocol/SPECIFICATION.md`. In outline:

- **Two packet types.** A *manifest* describes the session (transport, symbol size, block
  size, transfer length, optional key-derivation parameters, file name, type, length and
  SHA-256 digest). A *data* packet carries one encoding symbol identified by a block number
  and an encoding symbol id (ESI). Both start with a magic byte, a version and type byte and
  a 32-bit random session id, and end with a CRC-32C.
- **Overhead.** A data packet adds 16 bytes to its payload: 1.6% at the Balanced profile's
  987-byte symbols, 5.6% at the Compatibility profile's 271-byte symbols.
- **Self-describing stream.** The manifest is repeated on a fixed interval, so a receiver
  can join at any time. Data packets seen before the manifest are held (within limits) and
  used once it arrives.
- **Systematic and rateless.** ESIs below K are the source symbols themselves. ESIs from K
  upward are repair symbols that the sender can generate without end. Each repair symbol is
  a deterministic function of (session, block, ESI), so the receiver derives the same
  combination from the packet header alone and no coefficients travel with the data.
- **Integrity.** CRC-32C rejects damaged packets. The SHA-256 of the original file, carried
  in the manifest, is checked after reassembly, decryption and decompression. Success is
  reported only if it matches.
- **Confidentiality (optional).** A password is stretched with PBKDF2-HMAC-SHA256 (600,000
  iterations by default, random 16-byte salt per session) into an AES-256-GCM key. File
  metadata and payload are encrypted separately; the clear manifest header is bound as
  associated data.
- **Hostile input.** Every length is checked before use; transfer size, file size,
  pre-manifest buffering, session count and decoder working memory are bounded before
  anything is allocated.
- **Extension points.** A version nibble, transport, compression and KDF identifiers, flag
  bits and type-length-value manifest extensions with a "critical" bit.

Golden vectors (`test-vectors/vectors.json`) pin every primitive and whole packets. The
protocol documentation was checked by writing a second implementation from the prose
alone and reproducing the vectors with it.

## 5. Mathematical foundations

### 5.1 Capacity of one frame

A version-v QR symbol has (17 + 4v) modules per side. Its byte-mode capacity B(v, e) at
error-correction level e follows from the standard's block tables (v = 22, level L:
1003 bytes; v = 40, level L: 2953 bytes). A POTP data frame carries

    T = B(v, e) - 16    payload bytes.

Base45 in alphanumeric mode carries 2 bytes per 3 characters at 5.5 bits per character,
which is 97.0% of byte mode, less one marker character.

### 5.2 Goodput

With display rate f_d, the screen offers R_raw = T * f_d payload bytes per second. Goodput
is what survives:

    G = T * f_d * q * eta

where q is the fraction of *distinct* display frames that the receiver decodes, and eta is
the coding efficiency: source symbols divided by data packets the decoder needed, times
the share of frames that are not manifests. The design problem is to choose (v, e, f_d)
to maximise G, knowing that q falls as v and f_d rise.

### 5.3 The dense random linear fountain

Let a block have K source symbols. A repair symbol is the XOR of a uniformly random subset
of them. If the receiver is missing m source symbols and holds r repair symbols, the
source symbols it already has can be subtracted out, leaving r random equations in m
unknowns over GF(2). They are solvable exactly when the r x m coefficient matrix has rank
m. For a uniformly random binary matrix,

    P(rank = m) = prod_{i = r-m+1}^{r} (1 - 2^{-i})  >=  1 - 2^{-(r-m)}.

With r = m the product is about 0.289; each extra packet halves the failure probability.
The expected number of extra packets is about 1.6, independent of m and therefore of K
and of how many source symbols arrived directly. This is why a systematic first pass
costs a dense code nothing, and why its overhead in packets does not grow with the file.

On a channel that loses a fraction p of frames independently, the expected number of
frames the sender must show is therefore close to

    N = (K + 1.6) / (1 - p) * M / (M - 1)

with a manifest every M frames. For K = 103, p = 0.2 and M = 23 this gives 136.7 frames,
or 1.33 per source symbol; section 7.1 reports the measured value.

Decoding is online Gaussian elimination: each arriving packet is reduced against the rows
already held and either adds a pivot or is discarded as redundant. Work per packet is
O(K/32) word operations on coefficients plus O(T/4) per row operation on data, so a block
costs O(K^2 T) byte operations in the worst case. Blocks are capped at 1024 symbols by
default to bound this.

### 5.4 LT codes

An LT repair symbol XORs d source symbols, with d drawn from the robust soliton
distribution, which puts about half its mass on degrees 1 and 2 so that a peeling decoder
can make progress. Its overhead vanishes asymptotically but is tens of percent at K in the
tens and hundreds. Section 7.1 shows a second cost that is specific to systematic
operation.

### 5.5 Sampling a display with a rolling-shutter camera

Let the display hold each frame for T_d = 1/f_d and the camera start a capture every
T_c = 1/f_c. A capture reads the sensor rows over a readout time t_r, each row integrating
for an exposure t_e. A row whose exposure spans a display change records a blend; rows
before and after record different frames. The capture decodes only if the code's rows saw
a single frame, that is, if no display change falls inside a vulnerable window of length

    w ~ phi * t_r + t_e - tau

where phi is the fraction of the sensor height the code occupies and tau is the small
amount of blending the decoder tolerates.

Two consequences:

1. The probability that a capture at a random phase is clean is 1 - w * f_d.
2. Every display frame is guaranteed at least one clean capture when T_d >= T_c + w, i.e.

       f_d <= 1 / (T_c + w).

   Below this rate the receiver sees every frame. Above it some display frames are never
   captured cleanly and become erasures, which a fountain code can absorb, *provided the
   pattern of missed frames does not correlate with the transmission schedule*.

For a 30 fps camera with t_r = 20 ms, t_e = 8 ms and a code filling 88% of the height,
w is about 16 to 20 ms and the threshold is about 19 to 20 frames per second. Section 7.3
tests this prediction.

The proviso in item 2 matters. When f_d / f_c is a ratio of small integers a/b, the phase
of the display relative to the camera repeats every b captures, and the display frames
that are captured cleanly are exactly those whose index falls in certain residue classes
modulo a. Anything the sender does with a period sharing a factor with a can fall
entirely into the missed classes. Section 7.3 describes the defect this caused and the
fix.

## 6. Experimental methodology

### 6.1 Five kinds of figure

| Kind | What it is | Where |
| --- | --- | --- |
| 1. Theoretical maximum | T * f_d, the payload the screen offers | `raw_display_Bps` columns |
| 2. Transport-only simulation | Real sender and receiver, packets dropped by a seeded channel model, no images | `benchmarks/transport.ts` |
| 3. Software optical simulation | Real QR encoder, simulated display timing and camera, real QR decoder | `benchmarks/optical.ts`, `benchmarks/multi-qr.ts` |
| 4. Virtual camera, end to end | The web application in Chromium with a generated video as its camera | `tests/e2e/camera*.spec.ts`, `loopback.spec.ts` |
| 5. Physical devices | A real phone and screen | **not performed**; procedure in `docs/PHYSICAL_ACCEPTANCE_TEST.md` |

### 6.2 Transport simulation

The channel model (`packages/sim/src/channel.ts`) supports independent loss,
Gilbert-Elliott bursts, periodic outages, duplication, reordering within a window,
bit-flip corruption, late start and a single long interruption. Each trial builds a sender
for a seeded random file, pushes frames through the channel into a receiver until the
receiver has assembled the payload or the frame budget is spent, then finalises and
compares the output with the input. A trial counts as a success only if the bytes are
identical and the SHA-256 check passed.

### 6.3 Optical simulation

`packages/sim/src/optical-sim.ts` renders each display frame from the sender's real QR
matrix, then forms each camera frame by:

1. projecting the screen through a pinhole camera at a given pose (fill, rotation, yaw,
   pitch) with 2x supersampling;
2. applying the rolling shutter: each sensor row takes its content from the display frame
   or frames shown during that row's exposure, blended by overlap;
3. applying motion blur, Gaussian blur, brightness and contrast change, sensor noise,
   partial occlusion, cropping and JPEG compression as configured;
4. handing the image to the production decoder.

Time is simulated, so goodput figures do not depend on how fast the simulation runs,
except in the "slow receiver" experiment, which deliberately couples decode time to frame
dropping.

Three capture-quality tiers are used where the outcome depends on optics:

| Tier | Code fills | Pose | Blur sigma | Motion blur | Noise sigma | JPEG quality |
| --- | --- | --- | --- | --- | --- | --- |
| Steady and sharp | 88% of frame height | 2 deg rotation, 5 deg yaw | 0.7 px | none | 4 | 85 |
| Hand-held | 75% | 4 deg, 10 deg yaw | 1.1 px | 2.5 px | 7 | 70 |
| Poor (far, soft, noisy) | 60% | 8 deg, 15 deg yaw | 1.6 px | 4 px | 12, darker and flatter | 55 |

These tiers are modelling assumptions, not measurements of real phones. The model omits
lens distortion, demosaicing, moire, display response time, backlight flicker, autofocus
and auto-exposure behaviour, and timing jitter.

### 6.4 Environment and reproducibility

Apple M6 (12 cores, 24 GB), macOS 27.2, Node.js 26.13.1, zxing-wasm 3.1.8,
qrcode-generator 2.0.4, fflate 0.8.4. Every random input is derived from a fixed seed.
`node benchmarks/run-all.ts` regenerates all tables and charts in `artifacts/benchmarks/`;
`SUMMARY.md` there contains every table in full, and `environment.json` records the
machine. Wall-clock timings vary between runs; everything else is deterministic.

Sample sizes are small by design (2 to 4 seeds per optical configuration, 30 per transport
configuration). They are enough to rank configurations and find cliffs, not to estimate
small failure probabilities.

## 7. Results

Full tables: `artifacts/benchmarks/SUMMARY.md`. Analysis of the transport comparison in
more depth: `ALGORITHM_COMPARISON.md`.

### 7.1 Transport: which code, and at what cost (transport-only simulation)

100 KiB file, 1000-byte symbols (K = 103), 30 seeds per cell, median frames transmitted
per source symbol:

| Loss | Floor 1/(1-p) | Sequential | LT + peeling | LT + Gauss | RLF (default) |
| --- | --- | --- | --- | --- | --- |
| 0% | 1.00 | 1.05 | 1.05 | 1.05 | 1.05 |
| 5% | 1.05 | 2.02 | 1.41 | 1.39 | 1.13 |
| 10% | 1.11 | 2.44 | 1.50 | 1.50 | 1.18 |
| 20% | 1.25 | 3.29 | 1.69 | 1.67 | 1.33 |
| 30% | 1.43 | 4.17 | 1.96 | 1.95 | 1.49 |
| 50% | 2.00 | 7.23 | 2.76 | 2.59 | 2.11 |
| 70% | 3.33 | 14.91 | 4.50 | 4.02 | 3.50 |

All 840 trials reconstructed the file exactly. The measured 1.33 for RLF at 20% loss
equals the prediction of section 5.3.

**Acceptance budget.** Success within a fixed number of frames at 20% random loss, 50
seeds: RLF 34/50 at 1.3 x K, 50/50 at 1.4 x K and at 1.5 x K. LT reaches 49/50 only at
2.0 x K; sequential repetition reaches 19/50 at 3.0 x K. The documented budget is
**1.5 frames per source symbol at 20% loss**.

**Other loss patterns.** With Gilbert-Elliott bursts (mean length 2 to 60 frames),
periodic outages, 30% duplication, reordering within 16 packets, 10% corruption, a
receiver joining after K/2 or 3K frames, an interruption of K frames, and all of these
together, every scheme reconstructed every file (30/30 in every cell). RLF's reception
overhead (packets received beyond K) stayed at a median of one to four packets in every
condition that does not involve duplication, where the duplicates themselves are the
overhead.

**Why LT loses here, and a result on systematic coding.** A receiver that joins late and
sees only LT repair packets needs 3.9% more packets than K (with Gaussian decoding). The
same code after a systematic pass at 20% loss needs about 30% more. Low-degree soliton
packets are designed for decoding from nothing; once the receiver holds 80% of the source
symbols, most of them land entirely on symbols it already has. A dense code has no such
penalty. So systematic transmission is the right choice, but only with a code whose repair
symbols stay useful when most source symbols are known.

**Block size.** For a 1 MiB file at 20% loss, RLF's 95th-percentile reception overhead is
22% with 64-symbol blocks, 5.3% at 256, 2.6% at 1024 (the default) and 0.2% with a single
block. Small blocks lose because the transfer ends only when the unluckiest block does.

**Cost.** Single-threaded, RLF encodes at 39 to 73 MB/s and decodes at 41 to 56 MB/s for
files from 100 KiB to 32 MiB; LT is two to three times faster and it does not matter,
because the optical channel is about a thousand times slower than either. Generating one
repair packet for a 1024-symbol block takes 63 microseconds at 987-byte symbols. Peak
process memory for a 32 MiB transfer was 314 MiB against an idle baseline of about 92 MiB
(the benchmark holds its own copies of input and output).

### 7.2 Components (measured on the development machine)

| Stage | Compatibility (12-M) | Balanced (22-L) | High performance (32-L) | 40-L |
| --- | --- | --- | --- | --- |
| Payload bytes per frame | 271 | 987 | 1936 | 2937 |
| Header overhead | 5.6% | 1.6% | 0.8% | 0.5% |
| QR encode | 3.3 ms | 8.7 ms | 16.7 ms | 24.9 ms |
| Rasterise | 0.10 ms | 0.27 ms | 0.51 ms | 0.81 ms |
| Frames per second the sender could produce | 295 | 111 | 58 | 39 |
| Decode a clean 720p capture (median) | 0.42 ms | 0.77 ms | 1.43 ms | 2.06 ms |

Neither end is limited by computation on this hardware: the sender can produce frames 4
to 37 times faster than any profile shows them, and decoding takes a small fraction of a
33 ms camera interval. The limit is optical. (Phones are slower; section 7.7 looks at a
receiver with a deliberately slow decoder.)

**File preparation.** Hashing, compression and encryption together take 1 ms for 100 KiB
and 15 ms for 32 MiB of incompressible data; compressible data costs about 4 ms per MiB
to deflate. Key derivation (PBKDF2, 600,000 iterations) adds 38 ms on this machine and
will take several times longer on a phone.

**Compression.** DEFLATE is applied only when it saves at least 3%. On the test set it
shrank text to 35%, JSON to 19%, CSV to 23%, an uncompressed-stream PDF to 35% and source
code to 31%, and was correctly skipped for PNG, ZIP and random data. A JPEG saved 3.1%,
just over the threshold. At the Balanced profile's offered rate, compressing the 70 kB
JSON file saves about 4.8 seconds of transmission for 0.7 ms of CPU.

**Decoder options and preprocessing.** Across six capture scenes, ZXing's default
settings with the local-average binariser decoded everything that any configuration
decoded; the global-histogram binariser was faster but lost 13 to 20% of frames in four
scenes. Turning off the "try harder", rotation and downscale searches saved about 0.3 ms
per frame and cost one frame in thirty on a dark scene. Four preprocessing steps were
tried in front of the decoder (cropping to the last known code position, 2x downsampling,
contrast stretching, unsharp masking). None decoded a frame the plain decoder missed;
contrast stretching and sharpening tripled the per-frame cost, and downsampling lost
frames. Cropping halved decode time with no losses but decode time is not the bottleneck,
so **no preprocessing is used**. A code rotated 30 degrees and viewed 25 degrees off-axis
decoded in 30 of 30 frames with every configuration when it was wholly in view, and in
none when its corners were cut off by the edge of the frame: no decoder setting recovers
a clipped code.

### 7.3 Frame rate, and a defect the simulation found (software optical simulation)

Balanced-density code (version 22-L, 987 payload bytes), steady sharp capture, 4 seeds:

| Display fps | 30 fps camera: success | goodput | 60 fps camera: success | goodput |
| --- | --- | --- | --- | --- |
| 6 | 4/4 | 5.7 kB/s | 4/4 | 5.8 kB/s |
| 8 | 4/4 | 7.6 kB/s | 4/4 | 7.7 kB/s |
| 10 | 4/4 | 9.5 kB/s | 4/4 | 9.6 kB/s |
| 12 | 4/4 | 11.4 kB/s | 4/4 | 11.5 kB/s |
| 15 | 4/4 | 14.2 kB/s | 4/4 | 14.3 kB/s |
| 20 | 4/4 | 19.0 kB/s | 4/4 | 19.0 kB/s |
| 24 | 4/4 | 16.5 kB/s | 4/4 | 22.8 kB/s |
| 30 | 1/4 | (28.2 kB/s in the one success) | 4/4 | 28.4 kB/s |

The 30 fps camera behaves as section 5.5 predicts. Up to 20 frames per second every
display frame is captured cleanly at least once and goodput equals the offered rate less
manifests. At 24 the display outruns the clean-capture threshold (about 19 to 20): some
frames are never seen whole, the fountain code absorbs them, and goodput *falls* below the
20 fps figure. At 30 the camera and display are locked in phase; depending on the phase,
either every capture is clean or none is. A longer exposure (25 ms, a dim room) gave the
same pattern. The practical rule is a display rate of at most two thirds of the camera
rate; the classic "half" is more conservative than a fountain-coded stream needs.

**A defect found this way.** In the first run of this experiment, 24 fps failed in one
trial of four and never recovered however long it ran. With a 24 fps display and a 30 fps
camera the captures that come out clean fall on fixed residues of the frame index modulo
4, and the sender repeated its manifest every 24 frames, so in the unlucky phase *every*
manifest fell on a frame the camera never saw whole. The receiver collected data it could
not interpret, forever. The round-robin choice of block for repair symbols had the same
weakness for multi-block files. The fix was to make the default manifest interval prime
(23) and to rotate the starting block of each repair round by a hash of the round number.
After the fix all four trials at 24 fps succeed, and a unit test drives seven periodic
capture patterns through single-block and multi-block transfers. The test also keeps the
counter-example: interval 24 with every fourth frame hidden still stalls.

No project in the survey documents this failure, and any carousel or fountain stream with
a periodic control frame is exposed to it.

### 7.4 Density and capture quality (software optical simulation)

At 12 frames per second with a steady, sharp capture, every version from 6 to 40 decoded
in every trial at both 720p and 1080p, and goodput simply followed capacity: 1.4 kB/s at
version 6-L, 11.4 kB/s at 22-L, 34 kB/s at 40-L. **This is the simulator being kind, not a
finding about phones.** A rendered image has no lens distortion, no moire and perfect
focus; at 3.5 camera pixels per module, version 40 is far beyond what published
experience with real devices suggests.

The capture-quality tiers of section 6.3 are more informative (2 seeds per cell; highest
version that completed):

| Tier | 720p camera | 1080p camera |
| --- | --- | --- |
| Steady and sharp | 40 | 40 |
| Hand-held | 40 | 40 |
| Poor (far, soft, noisy) | 18 (22 and above fail) | 30 (34 and above fail) |

The failure is a cliff: a version either decodes almost every clean frame or none. In the
poor tier the cliff sits between about 4.5 and 3.9 camera pixels per module at both
resolutions (in the sharp tiers it lies below 3.5, the densest case tested). So
the density that maximises goodput is "the highest version on the safe side of the cliff
for the worst capture you expect", and the cost of guessing too high is total failure
rather than a slower transfer. This asymmetry is the argument for conservative defaults.

### 7.5 Binary versus Base45 (software optical simulation)

| Version | Binary (byte mode) | Base45 (alphanumeric mode) | Ratio |
| --- | --- | --- | --- |
| 12-L | 4064 B/s | 3936 B/s | 0.969 |
| 22-L | 11431 B/s | 11072 B/s | 0.969 |
| 32-L | 22424 B/s | 21729 B/s | 0.969 |

Base45 costs exactly its capacity ratio, 3.1%, and nothing else; decode rates were
identical. The decoder used here returns raw bytes, so **binary is the default**. Base45
is kept as an option for decoders that only return text, where it beats Base64 in byte
mode (75%) by a wide margin.

### 7.6 Error-correction level (software optical simulation)

Version 20 at 12 fps, increasing defocus blur, 2 seeds:

| Blur sigma | L (842 B) | M (650 B) | Q (466 B) | H (366 B) |
| --- | --- | --- | --- | --- |
| 1.0 to 2.5 px | 9.8 kB/s | 7.5 kB/s | 5.4 kB/s | 4.2 kB/s |
| 3.0 px | fails | 4.1 kB/s | 3.9 kB/s | 2.3 kB/s |
| 3.5 px and above | fails | fails | fails | fails |

Higher levels buy a narrow band of extra blur tolerance (here, one step of the sweep) at
a 23 to 57% cost in payload everywhere else. Levels M to H also decoded slightly more
rolling-shutter-blended frames (about 90% of captures against 81% for L), but those are
duplicates of frames already received, so goodput did not benefit. **L is the default for
the two faster profiles.** The Compatibility profile uses M: it is meant for the worst
conditions, where that narrow band is the point. Erasures are better handled by the
fountain code, which costs nothing when there is no loss.

### 7.7 The shipped profiles under stress (software optical simulation)

| Profile | Code | Display rate | Payload | Offered rate | Goodput, baseline |
| --- | --- | --- | --- | --- | --- |
| Compatibility | 12-M | 8 fps | 271 B | 2.2 kB/s | 2.1 kB/s |
| Balanced | 22-L | 12 fps | 987 B | 11.8 kB/s | 11.5 kB/s |
| High performance | 32-L | 15 fps | 1936 B | 29.0 kB/s | 27.9 kB/s |

Each profile was run through 20 conditions (2 seeds each): rotation, oblique
viewing, distance, defocus, motion blur, low contrast, overexposure, noise, heavy JPEG
compression, a covered corner, VGA and 1080p cameras, and a 15 fps camera.

- **Compatibility** completed every condition, including the code filling only 35% of the
  frame and a VGA camera.
- **Balanced** completed every condition in which the whole code was in view.
- **High performance** failed when viewed 40 degrees off-axis with 15 degrees of pitch,
  when the code filled only 35% of the frame, and in one of two trials with a 15 fps
  camera (its display rate then equals the camera rate; see 7.3).

**Rotation is harmless; cutting off a corner is not.** A code turned 20 or 45 degrees
decoded in every trial for all three profiles as long as the whole code stayed in view.
The same 20 degree turn with the code filling 88% of the frame height pushes its corners
outside the picture, and then Balanced and High performance failed completely (the
coarser Compatibility code survived). The user-facing advice follows directly: keep all
four corners in view, and do not zoom in so far that tilting the phone clips them.

**A slow receiver.** Multiplying decode time by 10 (about 45 ms per frame, a plausible
low-end phone) left Compatibility unaffected, cost Balanced 10% and cost High performance
62%. At 25 times (over 100 ms per frame) Compatibility kept 76% of its goodput, Balanced
43%, and High performance did not finish inside the time allowed. The receiver always
decodes the newest frame and drops the rest, so a slow device degrades to a lower
sampling rate rather than falling behind, but a fast display then outruns it for the
reason given in section 5.5.

**How the profile values were chosen.** Compatibility sits well inside the poor-tier cliff
at 720p (version 12 against a limit of 18) and uses level M and a slow rate. Balanced
(version 22) completes hand-held capture at both resolutions and poor capture at 1080p
but not at 720p, at a display rate that a 30 fps camera samples with wide margin. High
performance uses a density that survives hand-held capture in simulation and a rate below
the clean-capture threshold. All three are deliberately far below what the simulator
says is possible (40-L at 20 fps, 55 kB/s), because the simulator is optimistic and the
penalty for overreaching is failure. They are starting points to be corrected by physical
measurement.

### 7.8 Several codes at once (experimental, software optical simulation)

Is it better to show one dense code or a grid of sparser ones with the same total module
count? Steady sharp capture, 15 frames per second, 3 seeds:

| Layout | Modules across | Payload per display frame | Goodput |
| --- | --- | --- | --- |
| 1 x 32-L | 153 | 1936 B | 27.6 kB/s |
| 2x2 x 14-L | 162 | 1768 B | 26.1 kB/s |
| 3x3 x 8-L | 171 | 1584 B | 23.4 kB/s |
| 1 x 40-L | 185 | 2937 B | 41.6 kB/s |
| 2x2 x 18-L | 194 | 2808 B | 41.6 kB/s |
| 2x2 x 22-L | 226 | 3948 B | 57.5 kB/s |

At equal screen area a grid carries *less* than one code, because each small code pays
again for finder patterns, format information and quiet zones (9% less for 2x2, 18% less
for 3x3). A grid can exceed the single-code ceiling only by using more total modules than
version 40 allows (2x2 of version 22). The one real advantage observed is at the phase
lock of 7.3: at 30 fps on a 30 fps camera the single code succeeded in 1 of 3 trials and
the grids in 2 of 3, because the rolling shutter can spoil one row of the grid and leave
the other intact. **Verdict: negative for the product.** It stays in
`benchmarks/multi-qr.ts` as an experiment and is not part of the application or the
protocol.

### 7.9 End to end in a browser (virtual camera)

The Playwright suite runs the production build in Chromium with a generated Y4M video as
the camera device. The receiver page acquires frames through `getUserMedia`, decodes them
in a worker with the WebAssembly decoder, reconstructs the file, verifies its SHA-256
and offers it for download; the test compares the downloaded bytes with the original. A
second test does the same for an encrypted transfer, including a wrong password, and a
third closes the loop through the user interface: screenshots of what the sender page
actually paints, taken at arbitrary moments, are assembled into a video and played to the
receiver page as its camera.
These establish that the real application path works. They say nothing about optics: the
"camera" delivers the rendered frames unchanged.

## 8. Comparison with existing tools

No existing tool was benchmarked head to head; none could be driven through the same
simulated camera without rewriting it, and published figures are not comparable with each
other (section 2). What can be compared is design:

| | Typical open-source QR streamer | PhotonTransfer |
| --- | --- | --- |
| Loss recovery | Repetition, or LT with peeling | Systematic dense random linear fountain; measured overhead of 1 to 2 packets |
| Overhead at K of 100, 20% loss | 30 to 35% (LT, measured here) or 160% (repetition, measured here) | 1.5% |
| Payload encoding | Often Base64 in byte mode (75%) | Raw bytes (100%), Base45 fallback (97%) |
| End-to-end integrity | Often none or a CRC | SHA-256 of the original file, checked before the file is offered |
| Encryption | Rare | Optional AES-256-GCM with PBKDF2 |
| Specification | Source code | Written specification, golden vectors, second implementation check |
| Late join | Sometimes | Always (periodic manifest, data buffered until it arrives) |

The custom-symbol systems (libcimbar and research colour barcodes) reach higher rates
than any standard-QR stream can, and that remains true of this project.

## 9. Limitations

- **No physical measurements.** Every optical number is simulated. Expect real goodput to
  be lower, and expect the density cliff to arrive earlier. The procedure in
  `docs/PHYSICAL_ACCEPTANCE_TEST.md` records the measurements needed to replace the
  simulated defaults.
- **The optical model is optimistic** (section 6.3 lists what it omits). It ranks
  configurations and locates mechanisms; it does not predict absolute rates.
- **Small samples** in the optical experiments (2 to 4 seeds).
- **Whole file in memory** on both sides; 32 MiB was the largest transfer verified, in
  transport simulation only. At the Balanced profile's simulated rate a megabyte takes
  about a minute and a half, so optical transfers of that size are impractical anyway.
- **Decoding cost grows with the square of the block size.** Blocks are capped at 1024
  symbols; larger files pay about 1 to 3% extra overhead for being split.
- **Unencrypted transfers are not authenticated.** A hostile screen in view of the camera
  can substitute its own transfer. See the threat model.
- **One browser engine tested.** Only Chromium was exercised automatically.

## 10. Contributions

Stated with the caution that the review of prior work was broad but not exhaustive:

1. **A specified, testable protocol** for file transfer over animated standard QR codes,
   with deterministic repair symbols, golden vectors, and bounded receiver resources.
2. **Evidence that a dense random linear fountain is the right code at these block
   sizes**, with a measured 1 to 2 packet overhead against 30% for the LT code most tools
   use, at negligible computational cost relative to the channel.
3. **An explanation, with measurements, of why LT codes do poorly after a systematic
   pass** (4% overhead from repair symbols alone against 30% after a systematic pass).
4. **The periodic-capture stall**: an analysis and a reproducible demonstration that a
   fixed-period control frame can be hidden indefinitely at common display-to-camera rate
   ratios, with a simple remedy.
5. **A frame-rate rule for fountain-coded streams** derived from rolling-shutter geometry
   and confirmed in simulation: goodput peaks near 1/(T_c + w), about two thirds of the
   camera rate, rather than at one half.
6. **Negative results**: receiver-side preprocessing did not help the decoder used;
   higher QR error-correction levels do not pay for themselves behind a fountain code;
   grids of small codes carry less than one large code at equal area.
7. **A reproducible benchmark and simulator** for this problem, which the survey did not
   find elsewhere.

Items 2 to 6 rest on simulation and should be read as hypotheses confirmed in a model,
awaiting physical confirmation.

## 11. Future work

- Run the physical acceptance procedure across several phones and screens and replace the
  profile defaults with measured ones.
- Calibrate the optical model against those measurements (blur, moire, display response).
- An optional calibration step in which the receiver shows a code telling the sender
  which profile it can read; the protocol does not depend on it.
- RaptorQ as an additional transport for very large blocks, if large files become
  practical.
- Streaming reassembly to disk (Origin Private File System) to lift the memory limit.
- Custom symbols or colour, kept strictly separate from the standard-QR path.
- Native capture on mobile, where control over exposure and focus would matter more than
  decoding speed.


# Research gaps

What the literature and the existing tools leave open, which of those gaps this project
addressed, and which remain. Citation keys refer to `REFERENCES.md`. Statements about this
project's own results refer to `RESEARCH_REPORT.md` and `artifacts/benchmarks/`.

## 1. Gaps found in prior work

### 1.1 No reproducible benchmark for standard-QR streaming

The literature review found no peer-reviewed system that streams unmodified monochrome QR
codes and reports a file-transfer rate with enough detail to reproduce it. The academic
systems use custom barcodes (COBRA, RDCode, RainBar, LightSync), hidden modulation
(InFrame++, HiLight, ChromaCode) or OFDM (PixNet). The one survey devoted to streaming QR
codes [Sewpersadh2024] could only be read as an abstract. The single published parameter
sweep for standard QR is a blog post measuring one phone against one monitor
[Daniluk2018txqr].

Consequence: the questions a builder actually has (which QR version, which
error-correction level, what frame rate, how much redundancy) have no citable answers.

### 1.2 Reported rates are not comparable

Rates in the literature mix raw rate, goodput and per-condition bests, and secondary
sources disagree with primary ones by an order of magnitude (LITERATURE_REVIEW.md,
section f). Headline figures come from tripods, fixed lighting and short distances. Open
source projects quote a single best run or nothing at all.

### 1.3 Fountain-code choice is inherited, not measured

Almost every open-source QR-stream tool that uses coding uses an LT code with a peeling
decoder (TXQR, QRXfer, Decimen, qrs, qram). None publishes its reception overhead at the
block sizes it actually runs (tens to a few hundred symbols), where LT is known to be
weak: published figures exist only for K of 20 or less (up to 44.6% overhead) and K around
10,000 (about 5%) [MacKay2005], [Bodine2008]. None compares against a dense random linear
code, which is the obvious alternative at small K.

### 1.4 Systematic operation is unexamined

Tools either send only coded symbols (so a perfect channel still pays the code's overhead
and needs decoding) or send only source symbols in a loop. The interaction between a
systematic first pass and an LT repair stream is not discussed in the projects surveyed.

### 1.5 Frame-rate guidance is contradictory

Three rules appear: capture at twice the display rate [Hao2012COBRA], capture at half the
display rate with inter-frame coding [Hu2013LightSync], and capture at the display rate
with rolling-shutter correction [Zhang2018ChromaCode]. The first assumes no inter-frame
coding. The other two rely on reading *part* of a frame, which a standard QR decoder
cannot do. What the right ratio is for all-or-nothing QR frames behind a fountain code is
not stated anywhere we found.

### 1.6 Binary payloads through browser decoders

`BarcodeDetector` returns a string, and several JavaScript decoders pass byte-mode content
through a text decoder. Projects work around this with Base64 (33% overhead: TXQR,
QR-Stream, qrs, Optical Transfer) or avoid the problem with a WebAssembly decoder that
exposes raw bytes (QRXfer, Decimen). Base45 in alphanumeric mode [RFC9285], which costs
about 3%, is used by the EU health certificate but by none of the streaming tools surveyed.

### 1.7 Security is an afterthought

Among the tools whose documentation was read for the survey, only QR-Stream was found to document authenticated encryption. None documents
receiver-side resource limits, treatment of hostile manifests, or filename handling.
None publishes a protocol specification with test vectors that would let a second
implementation interoperate.

### 1.8 No software test bench

Physical experiments need two devices and a tripod and are not repeatable by a reader.
A few projects ship a packet-loss simulator (QR-Stream) or a canvas loopback (QRXfer).
None was found that models the camera (pose, rolling shutter, exposure, blur, noise) in
front of the real decoder, which is what is needed to explore density and frame-rate
trade-offs in software.

## 2. What this project contributes toward those gaps

| Gap | Contribution | Evidence | Strength of evidence |
| --- | --- | --- | --- |
| 1.1, 1.2 | A reproducible benchmark suite with seeded inputs and five explicitly separated kinds of figure | `benchmarks/`, `artifacts/benchmarks/SUMMARY.md` | Transport results: solid (exact simulation of the protocol). Optical results: simulation only. |
| 1.3 | Measured comparison of repetition, LT (peeling and Gaussian) and a dense GF(2) fountain at K from 1 to 1000 under random, burst and periodic loss | `ALGORITHM_COMPARISON.md` | Solid for the implemented LT parameters; other LT tunings untested |
| 1.4 | Measurement showing a systematic pass costs a dense code nothing but makes robust-soliton LT repair packets largely redundant (about 31% overhead after a systematic pass against about 3% from repair packets alone) | `ALGORITHM_COMPARISON.md`, Result 5 | Solid in simulation; one LT parameter set |
| 1.5 | Simulated sweep of display rate against camera rate for all-or-nothing QR frames behind a fountain code | `RESEARCH_REPORT.md`, section 7.3 | Simulation with an idealised camera clock; needs physical confirmation |
| 1.6 | Both encodings implemented and measured end to end; raw byte mode chosen, Base45 available | `RESEARCH_REPORT.md`, section 7.5 | Solid (capacity is arithmetic; decode parity measured) |
| 1.7 | Versioned protocol specification with golden vectors; threat model; enforced receiver limits; fuzzing | `docs/protocol/`, `docs/security/THREAT_MODEL.md`, `tests/fuzz/` | Implementation tested; no external audit |
| 1.8 | Optical simulator around the production decoder, plus a browser virtual-camera path | `packages/sim/`, `tests/e2e/` | The simulator's realism is itself unvalidated (see 3.1) |

## 3. Gaps that remain open

### 3.1 The optical simulator is not validated against hardware

This is the largest gap in the project. The camera model includes perspective, a rolling
shutter, exposure blending, Gaussian and motion blur, tone changes, sensor noise and JPEG
artefacts. It does not include lens distortion, demosaicing, moire between the display's
pixel grid and the sensor, display pixel response time, PWM backlight flicker, autofocus
and auto-exposure hunting, or the frame-timing jitter of a real browser camera pipeline.
Simulated results rank configurations plausibly and expose failure modes. They do not
predict what a given phone will achieve. Until the procedure in
`docs/PHYSICAL_ACCEPTANCE_TEST.md` has been run on several device pairs, every optical
number in this project is a hypothesis.

### 3.2 Density limits on real cameras

In simulation, denser codes keep winning until the modules approach the camera's
resolving limit, and where that limit falls depends strongly on the assumed blur. The
shipped profiles deliberately stop well short of the simulated optimum. Where the real
optimum lies for typical phones is unmeasured.

### 3.3 One-way adaptation

Without a reverse channel the sender cannot tell that its code is too dense. Options not
explored here: a calibration pass that cycles densities and lets the user report which one
scanned; a layered design in which every frame carries a coarse and a fine code so that
weak receivers still progress (the idea behind Strata and FOCUS); and an optional
receiver-to-sender QR shown at the end.

### 3.4 Memory-bounded large files

Sender and receiver hold the whole transfer in memory. Streaming reassembly to the Origin
Private File System, and decoding block by block with completed blocks flushed to disk,
would remove the limit. The block structure of the protocol already allows it; the
implementation does not do it.

### 3.5 Structured codes at large K

Dense elimination is quadratic in the block size. It is fast enough at the default block
size, and the round-robin block schedule costs about 1% overhead at two blocks and more
with many small blocks. A Raptor-style precode, or a block schedule weighted by remaining
need, would matter for files in the tens of megabytes. At optical data rates such
transfers take the better part of an hour, so the need is doubtful.

### 3.6 Colour and custom symbologies

Projects such as libcimbar report several times the rate of monochrome QR using custom
colour barcodes. That path gives up compatibility with standard decoders and with the
large body of QR tooling, and it is sensitive to display and camera colour processing.
It was not explored beyond the multi-code experiment with standard QR symbols.

### 3.7 Human factors

How long people will hold a phone steady, how they react to a progress indicator that
cannot promise a finish time, and which error messages actually help are untested. No
user study was run.

### 3.8 Cryptographic hardening

PBKDF2 was chosen because it is available natively everywhere. A recorded transfer can be
attacked offline at PBKDF2 speed. A memory-hard KDF, and authentication of unencrypted
manifests (for example a short code read aloud), are open.

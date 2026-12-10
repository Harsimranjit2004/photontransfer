# Algorithm comparison: getting a file across a channel that drops frames

This document explains which transport algorithm PhotonTransfer uses and why. Every number
comes from `artifacts/benchmarks/` and can be regenerated with
`node benchmarks/transport.ts`. These are **transport-only simulations**: packets pass
through a seeded loss model, and no QR code or camera is involved. The camera path is
covered in `RESEARCH_REPORT.md`.

## The problem

The sender shows one packet per display frame, forever, and never hears from the receiver.
The receiver misses frames (a camera frame straddles two display frames, a hand shakes, focus
hunts), may start late, and sees some frames twice. With no way to ask for a retransmission,
the question is how many frames the sender must show before the receiver can rebuild the
file.

If a fraction p of frames is lost, no scheme can finish in fewer than K / (1 - p) frames for
K source packets. The comparison below reports how close each scheme gets to that floor.

## Candidates

| Scheme | Idea | Implemented here | Notes |
| --- | --- | --- | --- |
| Sequential repetition | Loop the K chunks in order | yes (`seq`, the baseline) | A missed chunk costs a full extra lap. Used by QR-Stream, BBQr and the first TXQR protocol. |
| LT code | Repair packet = XOR of d random chunks, d drawn from a robust soliton distribution; decoded by peeling | yes (`lt`) with peeling and with Gaussian elimination | The usual choice in existing QR projects (TXQR v2, QRXfer, Decimen, qrs). Overhead is high for small K. |
| Dense random linear fountain over GF(2) ("RLF") | Repair packet = XOR of a random half of the chunks; decoded by Gaussian elimination | yes (`rlf`, the default) | Near-optimal overhead at any K. Decoding cost grows with K squared, so the file is split into blocks. |
| RaptorQ (RFC 6330) | Precode plus LT over GF(256), systematic, linear-time decoding | no | The standard answer for large blocks. No maintained pure TypeScript implementation was found; the Rust crate needs a WebAssembly build chain that was not available. See "Why not RaptorQ". |
| Reed-Solomon erasure code | MDS code, fixed rate | no | Optimal overhead but not rateless: the sender must choose the redundancy in advance, and a receiver that joins late gains nothing from a longer transmission unless the code is very long. |
| Random linear network coding over GF(256) | As RLF with byte coefficients | no | Removes the last one or two packets of overhead at eight times the coefficient size and slower arithmetic. Not worth it when the measured overhead is already under two packets. |

All coded transports in POTP are **systematic**: the first pass sends the original chunks,
so a receiver that loses nothing decodes without doing any algebra, and repair packets
follow.

## Result 1: random loss

100 KiB file, 1000-byte symbols (K = 103), 30 seeds per cell. "Frames per symbol" counts
every frame the sender showed, manifests included, divided by K.

| Loss | Floor 1/(1-p) | Sequential | LT + peeling | LT + Gauss | RLF |
| --- | --- | --- | --- | --- | --- |
| 0% | 1.00 | 1.05 | 1.05 | 1.05 | 1.05 |
| 5% | 1.05 | 2.02 | 1.41 | 1.39 | 1.13 |
| 10% | 1.11 | 2.44 | 1.50 | 1.50 | 1.18 |
| 20% | 1.25 | 3.29 | 1.69 | 1.67 | 1.33 |
| 30% | 1.43 | 4.17 | 1.96 | 1.95 | 1.49 |
| 50% | 2.00 | 7.23 | 2.76 | 2.59 | 2.11 |
| 70% | 3.33 | 14.91 | 4.50 | 4.02 | 3.50 |

(Medians. The 1.05 at zero loss is the manifest repeated every 23 frames.)

RLF stays within 4 to 8% of the floor at every loss rate, and most of that gap is the
manifest. Sequential repetition needs 2.5 times as many frames as RLF at 20% loss and 4.3
times as many at 70%. All 840 trials in this table reconstructed the file exactly.

Source: `transport-random-loss.csv`, chart `charts/transport-random-loss.svg`.

## Result 2: the acceptance criterion (20% loss, fixed budget)

The project's stated goal is reliable recovery at 20% random loss inside a documented
transmission budget. Success rate over 50 seeds when the sender stops after
`budget x K` frames:

| Budget (frames per source symbol) | Sequential | LT + peeling | LT + Gauss | RLF |
| --- | --- | --- | --- | --- |
| 1.3 | 0/50 | 1/50 | 1/50 | 34/50 |
| 1.4 | 0/50 | 1/50 | 1/50 | 50/50 |
| 1.5 | 0/50 | 6/50 | 7/50 | 50/50 |
| 2.0 | 1/50 | 49/50 | 49/50 | 50/50 |
| 3.0 | 19/50 | 50/50 | 50/50 | 50/50 |

**Documented budget: 1.5 frames per source symbol at 20% loss** (the floor is 1.25). With
RLF, 50 of 50 trials succeed at 1.5 and also at 1.4; the budget keeps the margin. The unit test `tests/unit/transfer.test.ts` asserts a
stricter 1.4 budget on its own 40 seeds.

Source: `transport-budget-20pct.csv`.

## Result 3: burst loss

Real optical loss comes in bursts (a second of hand shake, a focus hunt). Gilbert-Elliott
bursts and periodic outages, same file, 30 seeds:

| Loss pattern | Sequential | LT + Gauss | RLF | RLF p95 |
| --- | --- | --- | --- | --- |
| 20%, mean burst 2 frames | 3.02 | 1.71 | 1.30 | 1.48 |
| 20%, mean burst 5 | 2.85 | 1.75 | 1.39 | 1.65 |
| 20%, mean burst 20 | 1.93 | 1.51 | 1.17 | 1.83 |
| 50%, mean burst 10 | 6.22 | 2.52 | 1.98 | 2.70 |
| 10 lost in every 30 | 2.01 | 1.99 | 1.64 | 1.68 |
| 21 lost in every 105 | 9.41 | 1.84 | 1.47 | 1.50 |

A fountain code does not care *which* packets are lost, only how many, so bursts cost RLF
nothing beyond their length. The last row is the classic failure of repetition: an outage
whose period is close to the carousel length (K plus manifests = 108 here) hides the same
chunks on every lap, and repetition needs nine laps. This is the "phase lock" that
QR-Stream works around by shuffling each cycle.

With long bursts the spread grows (p95 of 1.83 at burst length 20): a trial that happens
to start inside a burst simply waits it out. That is a property of the channel, not the
code.

Source: `transport-burst-loss.csv`.

## Result 4: duplicates, reordering, corruption, late join, interruption

All at 20% loss, 30 seeds, 100% of trials reconstructed exactly for every scheme.

| Condition | Sequential | LT + Gauss | RLF |
| --- | --- | --- | --- |
| 30% of packets delivered twice | 3.15 | 1.75 | 1.33 |
| Reordering within 16 packets | 3.65 | 1.81 | 1.36 |
| 10% of packets corrupted (rejected by CRC-32C) | 4.42 | 1.92 | 1.47 |
| Receiver joins after K/2 frames (frames after joining) | 3.64 | 1.55 | 1.30 |
| Receiver joins after 3K frames, sees repair packets only (frames after joining) | 3.56 | 1.38 | 1.34 |
| Camera blocked for K frames mid-transfer | 4.25 | 2.52 | 2.33 |
| Bursts + duplicates + reordering + corruption + late join together | 4.21 | 2.13 | 1.69 |

Duplicates and reordering are free for a rateless code. Corruption behaves as extra loss
because a packet with a bad CRC is dropped before it reaches the decoder. A receiver that
joins late needs the same number of packets as one that was there from the start.

Source: `transport-pathologies.csv`.

## Result 5: why LT does badly here, and a finding about systematic LT

Two things hurt LT in this application.

**Small blocks.** LT's overhead is asymptotically small but large for the K values a QR
transfer has (a 100 kB file is about 100 packets). Frames per source symbol at 20% loss
(floor 1.25), 200-byte symbols:

| K | LT + peeling | LT + Gauss | RLF |
| --- | --- | --- | --- |
| 10 | 1.55 | 1.55 | 1.45 |
| 50 | 1.81 | 1.78 | 1.35 |
| 100 | 1.75 | 1.73 | 1.33 |
| 300 | 1.75 | 1.75 | 1.32 |
| 1000 | 1.74 | 1.74 | 1.31 |

**A systematic first pass wastes LT repair packets.** This is the more interesting result.
A robust-soliton repair packet has low degree most of the time (degree 1 or 2 with
probability about one half). After a systematic pass at 20% loss the receiver already holds
80% of the source symbols, so a degree-2 repair packet is useful only if at least one of
its two neighbours is among the missing 20%: most low-degree packets carry nothing new.
The measurements show it directly. In Result 4, a receiver that joins after the systematic
pass and sees *only* repair packets needs just 3.9% more packets than K with LT + Gauss.
The same code after a systematic pass needs about 30% more (Result 1). The soliton
distribution is tuned for decoding from nothing; it is the wrong distribution for filling
holes.

A dense code has no such problem: every repair packet covers about half of the missing
symbols whatever they are, so the first pass costs nothing. RLF's reception overhead is
about one packet (0.97% at K = 103) with or without the systematic pass.

So for this channel the answer to "can systematic coding outperform non-systematic
coding?" is: yes for a dense code (it is strictly better, because a loss-free receiver
finishes after exactly one pass with no decoding), and no for a plain LT code, where the
systematic pass and the soliton repair stream work against each other. Raptor-family codes
avoid this by construction; plain LT does not.

Source: `transport-small-k.csv`, `transport-pathologies.csv`,
chart `charts/transport-overhead-vs-k.svg`.

## Result 6: block size

Gaussian elimination costs grow with K squared, so POTP splits the payload into blocks of
at most `maxBlockSymbols` source symbols (default 1024) that are decoded independently.
Repair packets are dealt to the blocks round-robin. Smaller blocks decode faster but the
transfer only finishes when the *unluckiest* block does. 1 MiB file, 20% loss, 8 seeds:

| Max block symbols | Blocks | RLF frames/symbol | RLF p95 overhead | LT + Gauss frames/symbol |
| --- | --- | --- | --- | --- |
| 64 | 17 | 1.47 | 22.1% | 2.35 |
| 128 | 9 | 1.39 | 9.7% | 2.03 |
| 256 | 5 | 1.33 | 5.3% | 1.96 |
| 512 | 3 | 1.33 | 3.5% | 1.88 |
| 1024 (default) | 2 | 1.31 | 2.6% | 1.86 |
| 2048 | 1 | 1.30 | 0.2% | 1.76 |

The default of 1024 gives up about 1% against a single block and keeps decoding fast
(see Result 7). A future improvement would be to schedule repair packets toward blocks in
proportion to their size, or interleave so that one block's bad luck is shared.

Source: `transport-block-size.csv`.

## Result 7: cost and scaling

One process per row, 20% loss, 1000-byte symbols, default block size. Throughput is file
bytes divided by time spent in the encoder or decoder alone.

| File | RLF frames/symbol | RLF encode | RLF decode | LT encode | LT decode | Peak memory (RLF) |
| --- | --- | --- | --- | --- | --- | --- |
| 100 KiB | 1.26 | 73 MB/s | 41 MB/s | 70 MB/s | 34 MB/s | 95 MiB |
| 1 MiB | 1.34 | 54 MB/s | 50 MB/s | 125 MB/s | 80 MB/s | 98 MiB |
| 10 MiB | 1.35 | 39 MB/s | 50 MB/s | 99 MB/s | 81 MB/s | 163 MiB |
| 32 MiB | 1.35 | 45 MB/s | 56 MB/s | 150 MB/s | 103 MB/s | 314 MiB |

(Apple M6, Node 26, single thread. The memory baseline of an idle Node process with the
project loaded is about 92 MiB, and the benchmark itself keeps a copy of the input and of
the output.)

RLF is two to three times slower than LT per byte, and it does not matter: the optical
channel carries tens of kilobytes per second, about a thousand times less than either
codec can process. Encoding one repair packet at K = 1024 takes a fraction of a
millisecond (`micro-frame-pipeline.csv`). The choice should be made on overhead, and on
overhead RLF wins by 25 to 30 percentage points.

Memory grows linearly with the file: roughly 6 to 7 bytes of peak process memory per file
byte in this benchmark, of which about 2 are the test harness's own copies. Both ends hold
the whole transfer in memory. That bounds practical file size well before the codec does;
the receiver refuses transfers above a configurable limit (default 64 MiB) before
allocating anything.

Source: `transport-file-size-scaling.csv`.

## Decision

**Default transport: RLF**, systematic, blocks of up to 1024 symbols, decoded by online
Gaussian elimination over GF(2). It is within a few percent of the theoretical minimum
from K = 1 to K = 1000 and under every loss pattern tested, it is simple enough to specify
completely in a page (see `docs/protocol/SPECIFICATION.md`), and its cost is irrelevant
at optical data rates.

LT and sequential repetition stay in the protocol (transport ids 2 and 0) as comparison
baselines and for interoperability experiments. They are selectable in the app's advanced
settings and in the CLI.

## Why not RaptorQ

RaptorQ would be the right tool if blocks of tens of thousands of symbols were needed:
its decoding is linear in K and its overhead is about two symbols. Here it would buy
nothing measurable. RLF already needs about one extra packet per block, and the block
sizes an optical transfer reaches in practice (a 10 MiB file is about 10,000 packets, a
transfer that already takes many minutes) are handled by ten 1024-symbol blocks at a cost
of about 1% overhead. Against that, RFC 6330 is long and intricate, a from-scratch
implementation would be the largest and riskiest component in the project, and the
available implementation (the Rust `raptorq` crate) needs a WebAssembly toolchain.

POTP therefore makes **no claim of RFC 6330 compatibility**. The manifest's transport id
leaves room to add RaptorQ as transport 3 later without changing the packet format.

## Limits of this comparison

- The loss models are synthetic. Real camera loss has structure (periodic beat between
  display and camera rates, bursts from motion) that the periodic and Gilbert-Elliott models
  only approximate. The optical simulation in `RESEARCH_REPORT.md` exercises the same codes
  behind a simulated camera.
- The LT degree distribution uses fixed robust-soliton parameters. Tuning them, or using a
  distribution designed for systematic operation, would narrow the gap; it would not close
  it at small K.
- Thirty seeds per cell is enough to rank the schemes, not to estimate tail probabilities
  below a few percent.

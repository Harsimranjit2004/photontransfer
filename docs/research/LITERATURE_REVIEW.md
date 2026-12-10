# PhotonTransfer - Literature Review

Scope: published work relevant to one-way file transfer from a screen to a camera using animated standard QR codes with erasure coding across frames, decoded in a browser. Citation keys match `REFERENCES.md`, which records the URL each source was verified at and whether the full text or only the abstract was read.

Reading rules used here:

- A number is given only if it was read in a source during this review. Test conditions are quoted as the source states them.
- "(abstract)" means the figure comes from the paper's abstract; the evaluation section was not read.
- "(secondary)" means the figure comes from another paper's description of the system.
- Passages marked **Inference** are this review's engineering reading, not a claim made by the cited source.

---

## (a) The screen-camera channel and its impairments

**Capacity is large in principle.** Hranilovic and Kschischang framed an LCD-to-camera link as a pixelated MIMO optical channel and estimated 22.4 kb/frame for a 512x512-pixel LCD prototype (abstract) [Hranilovic2006]. Ashok et al. write capacity as camera frame rate times spatial bandwidth times log2(1 + SINR) per pixel, and report from calibration experiments that about 1 bit per camera pixel is achievable even when the screen is scaled onto 15% of each camera-image dimension, which for their LCD-monitor-to-tablet-camera setup was 2.6 m; at 30 fps and 1920x1080 that corresponds to 31 Mbps [Ashok2015]. This is a capacity estimate for an LCD monitor and a tablet camera, not a built modem.

**Perspective and lens blur.** [Ashok2015] folds perspective scaling and lens blur into one distortion factor: imaged screen pixels shrink with distance and angle, and blur leaks energy into neighbouring pixels. Measured capacity fell from about 6 bits per camera pixel with no blur to about 5 (hand-held) and about 2 (camera in motion). PixNet attacks the same impairments with 2D OFDM [Perli2010PixNet]; COBRA adapts block size and layout to blur [Hao2012COBRA]; Strata and FOCUS encode at several spatial granularities so that weaker receivers still decode a subset [Hu2014Strata], [Hermans2016FOCUS].

**Rolling shutter and frame mixing.** CMOS sensors expose line by line and displays refresh row by row, so a captured image can contain parts of two consecutive displayed frames. FareQR states the problem and the conventional remedy directly: when the display rate is close to the capture rate, mixed frames are hard to decode, and the usual fix is to capture at double the display rate so that one of every two captures is clean [Wang2020FareQR]. ChromaCode likewise corrects rolling-shutter boundaries before decoding [Zhang2018ChromaCode]. Styrofoam describes the same effect as inter-symbol interference within one exposure and inserts blank frames to remove it [LiKamWa2014Styrofoam].

**Refresh/capture rate mismatch.** Three positions appear in the literature:

1. *Capture at least 2x the display rate.* COBRA states that the camera capture rate has to be at least twice the screen refresh rate, and ran the sender at 15 barcodes/s against 30 fps capture. Lowering the refresh rate to 10 Hz raised the share of fully decoded barcodes from 80.1% (at 15 Hz) to over 98.5% [Hao2012COBRA].
2. *Capture at least 0.5x the display rate, with coding.* LightSync observes that phone camera rates vary between 8 and 30 fps (four phones), calls the 2x rule wasteful, and combines in-frame colour tracking with a linear erasure code across frames so that any rate combination works as long as the receive rate is at least half the transmit rate; it reports more than double the average throughput of previous approaches (abstract) [Hu2013LightSync].
3. *Capture rate equal to or above the display rate.* ChromaCode requires only this, with explicit rolling-shutter correction [Zhang2018ChromaCode].

**Inference for PhotonTransfer.** A standard QR decoder is all-or-nothing per frame, so in-frame tracking tricks (LightSync, FareQR) are unavailable. With a fountain code every lost or mixed frame is simply an erasure, so the display rate does not need to be half the capture rate; the optimum is whatever maximises decoded-frames-per-second times payload, and it should be measured per device pair. The only QR-specific data point found, [Daniluk2018txqr], reports that frame rates up to 15 fps had a negligible effect on transfer time and that the best run used 12 fps.

**Lighting, distance, angle.** [Yokar2023] evaluates a smartphone-to-smartphone link under normal and dark illumination, distance, tilt and rotation and concludes that conditions significantly affect PSNR and BER (abstract; no figures read). HiLight reports stable operation above 40 lux and up to 1 m and 60 degrees for a 10.5-inch screen [Li2015HiLight].

---

## (b) Barcode-stream systems and reported rates

No peer-reviewed system located in this review streams *unmodified, standard* monochrome QR codes and reports a file-transfer rate. The closest are Visfer (animated QR in a web framework; evaluation numbers not accessible) [Badam2019Visfer], FareQR (a colour QR at 77x77 modules with a custom border; reports block error rate only) [Wang2020FareQR], and the grey-literature project txqr [Daniluk2018txqr]. The survey [Sewpersadh2024] is devoted to this topic but only its abstract could be read.

| System | Year | Barcode / modulation | Reported rate | Conditions as reported | Source |
|---|---|---|---|---|---|
| Pixelated MIMO | 2006 | Spatial multitone on LCD | 22.4 kb/frame (capacity estimate) | 512x512 LCD, CCD camera, range 2 m | [Hranilovic2006] abstract |
| PixNet | 2010 | 2D OFDM | up to 12 Mb/s | off-the-shelf LCDs and cameras, 10 m, view angles up to 120 degrees | [Perli2010PixNet] abstract |
| PixNet re-implemented on phones | 2012 | 97x97 OFDM symbol | 6.4 kbps | two Google Nexus phones aligned, 5 in, 15 fps display, 30 fps capture | [Hao2012COBRA] |
| COBRA | 2012 | Custom colour barcode | max 225 kbps; 91-172 kbps real-time | 225: 6-px blocks, Nexus S to HTC Inspire. 91-172: 5 in, 0 degree angle, indoor light, 64-98% frames decoded. 15 barcodes/s, 30 fps capture | [Hao2012COBRA] |
| LightSync | 2013 | Colour barcode + inter-frame linear erasure code | "more than double" prior approaches (no absolute figure in abstract) | several phones, cameras at 8-30 fps | [Hu2013LightSync] abstract |
| LightSync | 2013 | same | 10 kbps (secondary) | not stated | [Saeed2019OCC] Table |
| RDCode | 2014 | Packet-frame-block barcode, 3-level ECC incl. inter-frame | at least 2x COBRA; error rate reduced to 10% | not in abstract | [Wang2014RDCode] abstract |
| RDCode | 2014 | same | 17 kbps (secondary) | not stated | [Saeed2019OCC] Table |
| Styrofoam | 2014 | Multi-bit RGB symbols + blank frames | 69.1 kbps; 2.9x unsynchronised schemes | smartphone display and camera | [LiKamWa2014Styrofoam] abstract |
| Strata | 2014 | Layered (hierarchical) code | none in abstract; lower capacity than single-layer codes, wider range | - | [Hu2014Strata] abstract |
| RainBar | 2015 | Colour barcode | none in abstract ("higher average throughput") | Android phones | [Wang2015RainBar] abstract |
| InFrame++ | 2015 | Hidden, in video | 150-240 kbps; up to 360 kbps at data:video 1:6 | 120 FPS, 24-inch LCD, one data frame per 12 frames | [Wang2015InFramePP] abstract |
| HiLight | 2015 | Hidden, alpha-channel | 1.1 kbps at 84-91% accuracy | Samsung Tab S to iPhone 5s | [Li2015HiLight] |
| SoftLight | 2016 | Rateless code over any barcode layout | 22 KB photo in 0.6 s; 2.2x goodput of prior state of the art | two Android smartphones | [Du2016SoftLight] abstract |
| TextureCode | 2016 | Hidden, texture-adaptive | goodput 16.52 kbps (dynamic), 15.16 kbps (static) | 24-inch monitor at 120 Hz, iPhone 6 at 240 fps, 70 cm, tripod | [Nguyen2016TextureCode] |
| ChromaCode | 2018 | Hidden, lightness in uniform colour space | raw 777 kbps, goodput 120 kbps, BER 0.05 | 27-inch 120 Hz monitor, Nexus 6P, 50 cm; 309 kbps raw at 180 cm | [Zhang2018ChromaCode] |
| FareQR | 2020 | Colour QR, 77x77 modules + border | no throughput reported | Huawei P10 to OnePlus 7, 27 fps display, 30 fps capture, 10 cm, 100 lux, 60 codes, MATLAB | [Wang2020FareQR] |
| DeepLight | 2021 | Hidden, DNN decoder | goodput >= 0.95 kbps, frame error rate < 0.2 | hand-held phone, about 2 m | [Tran2021DeepLight] abstract |
| Streaming-QR survey | 2024 | Survey | "900 kbps achievable"; 24x storage; 7.6673 Mbps with distortion eliminated | not in abstract | [Sewpersadh2024] abstract |
| txqr (grey) | 2018 | Standard QR + LT code | about 13 KB in 501 ms; author's "almost 25kbps" | iPhone on tripod facing monitor, 12 fps, 1850 bytes/QR, low ECC | [Daniluk2018txqr] |
| libcimbar (grey) | - | Custom colour tile grid + fountain code | "850 kilobits/s (~106 KB/s)" | monitor to phone camera; details not read | [libcimbar] |

Arithmetic on the SoftLight abstract: 22 KB in 0.6 s is about 37 kB/s, roughly 290 kbit/s; [Saeed2019OCC] lists SoftLight at 317 kbps.

**Reading of the table.** Custom colour barcodes on phones cluster at roughly 70-300 kbps at 10-15 cm, tripod-grade alignment. Hidden-in-video schemes are one to two orders of magnitude slower in goodput. Megabit figures (PixNet, Ashok) involve large monitors and are capacity or best-case results. **Inference:** a standard monochrome QR stream decoded in JavaScript should not be planned against the 200+ kbps figures; those depend on colour, custom layouts and native image pipelines.

**Colour and high-density symbologies.** Microsoft's High Capacity Color Barcode [Parikh2008HCCB] and JAB Code [ISO23634] raise density by using colour, and HiQ shows that decoding high-capacity colour QR codes on phones needs explicit modelling of chromatic distortion and cross-channel and cross-module interference (evaluated on 5,390 samples; abstract) [Yang2018HiQ]. Neither standard's text was accessible, so no capacity figures are given. **Inference:** colour multiplies density but removes compatibility with stock QR decoders and adds a colour-calibration problem; it is out of scope for a standard-QR browser implementation.

**Inter-frame coding in these systems.** LightSync uses a linear erasure code across frames [Hu2013LightSync]; RDCode adds inter-frame error correction as its third level [Wang2014RDCode]; SoftLight uses a rateless code with per-bit confidence [Du2016SoftLight]; txqr uses LT codes and reports that decoding-time variance dropped sharply versus looping the sequence [Daniluk2018txqr]; Blockchain Commons UR sends the plain fragments first and then XOR-mixed fragments, with a CRC-32 of the whole message in every part [BCUR2020]; libcimbar uses Reed-Solomon within a frame and a fountain code across frames [libcimbar].

---

## (c) QR capacity facts

All values are from the DENSO WAVE tables [DensoQR]. Version v has (17 + 4v) modules per side (21x21 at version 1, 177x177 at version 40). Capacities are maximum characters for a single-mode symbol.

| Version (modules) | Mode | L | M | Q | H |
|---|---|---|---|---|---|
| 1 (21x21) | Alphanumeric | 25 | 20 | 16 | 10 |
| | Byte | 17 | 14 | 11 | 7 |
| 10 (57x57) | Alphanumeric | 395 | 311 | 221 | 174 |
| | Byte | 271 | 213 | 151 | 119 |
| 15 (77x77) | Alphanumeric | 758 | 600 | 426 | 321 |
| | Byte | 520 | 412 | 292 | 220 |
| 20 (97x97) | Alphanumeric | 1,249 | 970 | 702 | 557 |
| | Byte | 858 | 666 | 482 | 382 |
| 25 (117x117) | Alphanumeric | 1,853 | 1,451 | 1,041 | 779 |
| | Byte | 1,273 | 997 | 715 | 535 |
| 30 (137x137) | Alphanumeric | 2,520 | 1,994 | 1,429 | 1,080 |
| | Byte | 1,732 | 1,370 | 982 | 742 |
| 40 (177x177) | Alphanumeric | 4,296 | 3,391 | 2,420 | 1,852 |
| | Byte | 2,953 | 2,331 | 1,663 | 1,273 |

Data-bit totals from the same tables: version 20 has 6,888 / 5,352 / 3,880 / 3,080 bits and version 40 has 23,648 / 18,672 / 13,328 / 10,208 bits at L / M / Q / H. Going from L to H at a fixed version roughly halves the payload (version 20 byte mode: 858 to 382).

Note: the explanatory sentence on the DENSO page gives "152, 25, 17, 10" for version 1-L as data bits, numerals, binary and Kanji; the table itself shows numeric 41 and alphanumeric 25, so the sentence omits the numeric figure. The table values are used here.

---

## (d) Erasure and fountain coding for one-way broadcast

**Why rateless.** With no return channel the sender cannot learn which frames were lost. A fountain encoder emits an unbounded stream of encoded symbols and the receiver decodes from any sufficiently large subset [Luby2002], [MacKay2005].

**LT codes.** Luby proves that k input symbols are recovered from any k + O(sqrt(k) ln^2(k/delta)) encoding symbols with probability 1 - delta, with average symbol degree O(ln(k/delta)), using the Robust Soliton distribution (R = c ln(k/delta) sqrt(k)) and belief-propagation "peeling" [Luby2002]. The overhead term vanishes relative to k only as k grows. Luby notes that the analysis is pessimistic and that heuristic designs do better in simulation.

**LT at small K.** This is the regime PhotonTransfer mostly occupies (a 100 KB file at 500 bytes per frame is K = 200).

- MacKay: in practice LT codes can be tuned so that K of about 10,000 is recovered with about 5% overhead; his illustrated runs at K = 10,000 (c = 0.03, delta = 0.5) complete within 10% [MacKay2005].
- Hyytia et al. computed exactly optimal degree distributions for very short messages and state that for such small N "the performance of LT codes is rather poor": the relative overhead (E[T] - N)/N peaks at 44.6% at N = 9 and declines only slowly beyond that, within the N <= 20 range they analysed [Hyytia2007].
- Bodine and Cheng tune Robust Soliton parameters for small messages to cut latency and accept that this does not minimise overhead (abstract) [Bodine2008].
- No verified overhead figure for K between about 30 and 1,000 was found. This gap matters and should be closed by simulation.

**Dense random linear fountain over GF(2).** Each encoded packet is the XOR of a uniformly random subset of the K source packets; the receiver solves by Gaussian elimination. MacKay gives: the probability that a random K-by-K binary matrix is invertible is 0.289 for any K larger than 10; with E excess packets the failure probability is bounded by delta(E) <= 2^-E for any K; so about K + log2(1/delta) packets suffice. Encoding costs K/2 packet operations per packet; decoding costs about K^3 binary operations for inversion plus K^2/2 packet operations, which he calls unimportant for K below about one thousand [MacKay2005]. **Inference:** ten extra frames give a failure bound below 0.1% regardless of K, which beats peeling-decoded LT at small K by a wide margin. The cost is a K-bit coefficient vector per frame, or a PRNG seed from which it is regenerated.

**Larger fields.** Random linear network coding shows that decoding failure probability is on the order of the inverse of the field size [Ho2006RLNC]. **Inference:** coefficients over GF(256) make decoding from exactly K packets almost certain, at the price of table-based multiplication.

**Raptor, RaptorQ, online codes.** Raptor codes pre-code the source with a high-rate code and then apply a weak LT code, giving linear-time encoding and decoding with a constant, arbitrarily small overhead; LT codes have vanishing overhead but superlinear cost. The paper also introduces systematic Raptor codes and inactivation decoding, which it describes as an ML decoder [Shokrollahi2006]. Online codes are an independent construction of the same era with constant-time generation of each block [Maymounkov2002]. Standardised forms:

- RFC 5053 (Raptor "R10"): systematic, operations over GF(2) (XOR only), source blocks of 4 to 8,192 symbols [RFC5053].
- RFC 6330 (RaptorQ): systematic, arithmetic over GF(256), 1 to 56,403 source symbols per block, up to 2^8 source blocks. Section 5.8 requires a compliant decoder, given encoding symbols with independently and uniformly random IDs, to fail at most 1 in 100 times with K' symbols, 1 in 10,000 with K'+1 and 1 in 1,000,000 with K'+2, where K' is K padded to the next table value [RFC6330]. Design rationale and simulations are in [ShokrollahiLuby2011] (abstract only).

**Systematic transmission.** Both RFCs and the UR scheme [BCUR2020] send the source symbols unmodified first. **Inference:** on a clean channel a systematic stream completes in exactly K frames with no decoding work, so it is the right default.

---

## (e) Binary-to-text encoding: Base45 in QR alphanumeric mode

Base45 maps each 2-byte pair to 3 characters from the 45-character set that QR alphanumeric mode supports (0-9, A-Z, space, $ % * + - . / :); a trailing single byte takes 2 characters. The RFC contrasts this with Base64's 3 bytes in 4 characters and notes that Base32 and Base64 are poor fits for alphanumeric mode [RFC9285]. [BCUR2020] makes the same point: Base64 needs both letter cases and so cannot use alphanumeric mode.

Arithmetic from the [DensoQR] tables:

- Alphanumeric density: version 40-L holds 4,296 characters in 23,648 data bits, 5.50 bits per character.
- Base45 puts 16 payload bits into 3 characters = 16.5 symbol bits: 16 / 16.5 = 97.0% of raw byte mode.
- Version 20-L: 1,249 characters gives 416 triplets = 832 bytes, against 858 bytes in byte mode (97.0%).
- Version 15-M: 600 characters gives 400 bytes, against 412 (97.1%).
- Version 40-L: 4,296 characters gives 2,864 bytes, against 2,953 (97.0%).
- Base64 text in byte mode at version 20-L: 858 characters gives 214 quads = 642 bytes (74.8%). Base45 carries about 1.30x as much as Base64 in the same symbol.

**Inference:** raw byte mode is still the densest option (100%), but it needs a decoder that returns bytes untouched. Where the scanning API returns only a text string, Base45 in alphanumeric mode costs about 3% and avoids character-set ambiguity.

---

## (f) Claims that look hard to reproduce or need independent validation

1. **Megabit rates.** PixNet's 12 Mb/s at 10 m [Perli2010PixNet] used LCDs and cameras that are not phones; COBRA's authors measured their own phone implementation of PixNet at 6.4 kbps [Hao2012COBRA]. The 31 Mbps of [Ashok2015] is a capacity estimate. The 900 kbps and 7.6673 Mbps in the [Sewpersadh2024] abstract could not be traced to conditions.
2. **Secondary rates disagree with primary abstracts.** [Saeed2019OCC] lists LightSync at 10 kbps and RDCode at 17 kbps, while their own abstracts claim more than 2x earlier systems and at least 2x COBRA (which reports 91-172 kbps). TextureCode's authors cite InFrame++ at 18 kbps [Nguyen2016TextureCode] against 150-240 kbps in the InFrame++ abstract [Wang2015InFramePP]. Different metrics (raw rate, goodput, per-condition) are being mixed; none of these should be used as a benchmark without the original evaluation sections.
3. **Raw throughput versus goodput.** ChromaCode's 777 kbps raw becomes 120 kbps goodput at BER 0.05 [Zhang2018ChromaCode]. Rates quoted without stating which is meant are not comparable.
4. **Ideal geometry.** Headline numbers come from 5 in to 70 cm, tripods, fixed lighting and 2012-2018 flagship phones. COBRA's decode share dropped from over 98.5% to 80.1% just by moving from 10 Hz to 15 Hz refresh [Hao2012COBRA].
5. **FareQR is not an end-to-end result.** Despite the title, the paper evaluates only the frame-alignment module, in MATLAB, on 60 colour QR codes at 10 cm; it reports block error rate, no throughput, and leaves the Android implementation as future work [Wang2020FareQR].
6. **txqr's units.** About 13 KB in 501 ms is about 26 kB/s, or about 208 kbit/s, so "almost 25kbps" presumably means kilobytes per second. Also, 12 fps for 0.5 s is about 6 frames of 1,850 bytes (about 11 kB), less than the stated 13 KB. Single best run, not a mean [Daniluk2018txqr]. Treat as an upper anecdote.
7. **libcimbar's 850 kbit/s** is a README claim for a custom colour format; conditions were not read [libcimbar].
8. **LT overhead at practical K.** Luby's bound hides constants; verified numbers exist only for K <= 20 (up to 44.6%) and K of about 10,000 (about 5%). Robust Soliton parameters (c, delta) strongly affect the result [MacKay2005], [Bodine2008]. Simulate before committing to LT.
9. **RaptorQ failure figures** in RFC 6330 are conformance requirements under random symbol IDs, not measurements of a particular JavaScript implementation [RFC6330].
10. **The 2^-E bound** assumes each coefficient is an independent fair bit. A weak PRNG or a sparse degree distribution invalidates it [MacKay2005].
11. **Not verified at all:** numeric results of [Yokar2023] and [Badam2019Visfer] (paywalled), the body of [Sewpersadh2024], JAB Code's colour counts [ISO23634], and HCCB details [Parikh2008HCCB].

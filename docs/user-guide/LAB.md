# The Lab

The **Lab** page is a set of tools for looking inside PhotonTransfer: how it copes with missed codes, what the data it sends looks like, and how fast your
device is. You do not need it to send or receive files.

Everything in the Lab runs on your device. Most of it is simulation: the app pretends to send a file through an imperfect link and measures what happens.
Simulations are not measurements of real cameras or screens. Where a tool measures something real (your device's speed), it says so.

The Lab has five tabs.

## Compare transports

![The Compare transports tab](../screenshots/lab-compare.png)

A "transport" is the method used to make up for codes the camera misses. This tab sends the same pretend file through the same pretend lossy link using each
method and compares them:

- **Sequential repeat**: show the file's pieces in order, over and over.
- **RLF + Gaussian elimination**: the default. Spare pieces are made by mixing many pieces of the file together.
- **LT + Gaussian elimination** and **LT + peeling**: another kind of fountain code, decoded in two different ways.

No QR codes or cameras are involved here; pieces are simply dropped at random according to the settings.

Settings:

| Field                      | Meaning                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------- |
| File size (KiB)            | Size of the random test file                                                                 |
| Symbol size (bytes)        | How much data each piece carries. 987 matches the Balanced profile                           |
| Block size (symbols)       | How many pieces are grouped together for recovery                                            |
| Loss model                 | No loss, Independent random loss, or Burst loss (Gilbert-Elliott), where losses come in runs |
| Loss rate (%)              | The share of codes that go missing                                                           |
| Mean burst length (frames) | For burst loss: how long a typical run of losses is                                          |
| Trials per transport       | How many times each method is tried                                                          |
| Random seed                | Change this for a different random pattern. The same seed always gives the same result       |
| Budget (x file size)       | How long the sender keeps going before the trial is counted as a failure                     |

Press **Run comparison**. **Stop** ends it early.

Results:

- A bar chart of **frames per symbol**: how many codes the sender had to show for each piece of the file. Lower is better. The dashed line is the best any
  method could possibly do at that loss rate.
- A table with, for each method: **Verified** (how many trials rebuilt the exact file within the budget), the typical and 90th-percentile frames per symbol,
  **Reception overhead** (how many more codes the receiver needed than the bare minimum), and encode and decode times on this device.

**Export JSON** and **Export CSV** save the results as a file.

## Recovery curve

![The Recovery curve tab](../screenshots/lab-recovery.png)

This tab runs one simulated transfer per method and draws how much of the file the receiver has worked out as codes go by. It uses the same settings as the
first tab, without the trial count and budget.

Press **Simulate**. The chart shows the share of the file recovered (up the side) against the number of codes sent, as a multiple of the file's size (along
the bottom). The fountain codes climb steadily and finish. Plain repetition stalls while it waits for particular missing pieces to come round again. The
legend says after how many codes each method finished.

## Packet inspector

![The Packet inspector tab](../screenshots/lab-inspector.png)

Each QR code carries one "packet": a small block of data with a header. This tab takes a packet apart.

- Press **Sample manifest**, **Sample source packet**, **Sample repair packet** or **Corrupted packet** to load an example, or paste a packet as hexadecimal
  into **Packet (hex)**.
- The bytes are shown coloured by field: magic, version and type, session id, block and symbol id (for data packets) or manifest fields, and the CRC-32C
  checksum at the end.
- A table lists what each field means: the kind of packet, session, sizes and, for a manifest, the file's name, type and size (or "(encrypted)").

The corrupted sample shows what happens to a damaged packet: `valid` is `false` and the error is `bad-crc`. This is the same check the receiver applies to
every code it reads.

## Optical budget

This tab shows how much a QR code can hold, straight from the QR standard. It is arithmetic, not measurement.

- Choose the **Error correction** level and a **Frame rate (fps)**.
- The table lists, for a range of code sizes: the number of squares per side, the QR code's capacity in bytes, how much of that is file data after the
  16-byte header, the header's share, the capacity with Base45 encoding, and **Max goodput**, which is the file data per code multiplied by the frame rate, less the
  share of codes that carry the file's description. Rows that match
  one of the built-in profiles are marked "(profile)".

"Max goodput" assumes the camera catches and reads every single code. Real cameras do not. It is a ceiling, not a prediction.

**Generate test stream** shows an animated code filled with random data at the chosen **Preview QR version**, error correction and frame rate. Point a
receiver at it to find out whether a given combination scans with your devices before using it for a real file. The receiver will show progress but the data
is meaningless. Press **Stop test stream** to end it.

## Device performance

Press **Run measurements** to time the main steps on this device and browser:

- Preparing a 1 MiB file
- Generating repair pieces
- Encoding and decoding 1 MiB with a quarter of the codes dropped
- Reassembling and checking the file
- For each built-in profile: making a QR code, and reading one back with the Fast and the Thorough decoder settings

These are real timings for this device. The page may be unresponsive for a moment while they run. The QR reading test uses clean, computer-generated pictures, so it shows the
least time a picture can take; real camera pictures are larger and noisier and take longer.

**Export JSON** saves the results together with the browser's identification string and the time.

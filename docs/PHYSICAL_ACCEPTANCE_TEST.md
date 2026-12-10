# Physical-device acceptance test

**Status: not yet run.** No physical camera or second device was available while this
project was built. Everything that could be verified in software has been (see
`FINAL_DELIVERY.md`). This document is the procedure for the remaining step: a person with
two real devices confirming that the product works through real optics, and recording real
numbers.

Do not copy numbers from `artifacts/benchmarks/` into the results table below. Those are
simulations.

## What you need

- A sender: any laptop or desktop with a screen of at least 13 inches.
- A receiver: a phone or tablet with a rear camera and a current browser
  (Chrome or Safari).
- Both devices on the same network once, for the first load only.
- About 30 minutes.

## Setup

1. On the sender machine:

   ```bash
   npm ci
   ```

   ```bash
   npm run build
   ```

   ```bash
   npm run serve:https
   ```

   The command prints an address such as `https://192.168.0.20:8443/`.

2. Open that address on the sender's own browser and on the phone. The certificate is
   self-signed, so each browser shows a warning once; accept it.
3. On both devices wait until the footer reads **Ready to work offline**.
4. Turn Wi-Fi and mobile data off on the phone (aeroplane mode), and disconnect the sender
   from the network. Reload both pages. They must still open. This is test A1.
5. Set the sender's screen brightness to maximum and turn off night-shift or true-tone
   colour filters. Clean the phone's camera lens.

## Test files

Use the files in `artifacts/demo/inputs/`. Their SHA-256 digests are in
`artifacts/demo/integrity.json`.

| Id  | File                        | Size   |
| --- | --------------------------- | ------ |
| F1  | `report.pdf`                | 19 kB  |
| F2  | `photo.jpg`                 | 16 kB  |
| F3  | `picture.png`               | 274 kB |
| F4  | `notes.txt` with a password | 60 kB  |

## Procedure

For every row: on the sender choose **Send**, pick the file and profile, press
**Start transmission** and use the full-screen button. On the phone choose **Receive**,
press **Start camera**, and hold the phone so the code fills most of the preview. Start a
stopwatch when the phone first shows the file name and stop it when it shows the
completion screen. Save the file and compare its SHA-256 with the original
(`photon verify a b` on a computer, or `shasum -a 256`).

| Test | What to do                                                                      | Pass when                                                 |
| ---- | ------------------------------------------------------------------------------- | --------------------------------------------------------- |
| A1   | Offline start (setup step 4)                                                    | Both pages load with no network                           |
| A2   | F1, Compatibility profile, phone on a stand about 30 cm away                    | File saved, digest matches                                |
| A3   | F1, Balanced profile, phone on a stand                                          | File saved, digest matches                                |
| A4   | F1, High performance profile, phone on a stand                                  | Record the result either way                              |
| A5   | F2, Balanced, hand-held                                                         | File saved, digest matches                                |
| A6   | F3, Balanced, hand-held                                                         | File saved, digest matches; note the time                 |
| A7   | F4 with password `test 1234`, Balanced                                          | Wrong password is refused; right password yields the file |
| A8   | F1, Balanced; cover the camera with a hand for 5 seconds mid-transfer           | Transfer resumes and completes                            |
| A9   | F1, Balanced; start the phone's camera only 10 seconds after the sender started | Transfer completes (late join)                            |
| A10  | F1, Balanced; tilt the phone about 30 degrees and rotate it to landscape        | Transfer completes                                        |
| A11  | F1, Balanced; walk back until the code fills a third of the preview             | Record whether it completes                               |
| A12  | Deny the camera permission, then press Start camera                             | A clear message explains how to allow the camera          |
| A13  | During A3 press Pause, wait 5 seconds, press Resume                             | Receiver progress stops and then continues                |
| A14  | Receiver: press Cancel during a transfer                                        | Camera indicator of the phone turns off                   |

Repeat A2, A3 and A5 three times each so that a median can be reported.

## Results table (fill in)

Record the devices exactly: model, OS version, browser version, screen size and
resolution, camera resolution reported by the receiver's technical details panel.

| Test | Run | Sender device | Receiver device | Completed | Seconds | File bytes / second | Digest matches | Notes |
| ---- | --- | ------------- | --------------- | --------- | ------- | ------------------- | -------------- | ----- |
| A2   | 1   |               |                 |           |         |                     |                |       |
| A2   | 2   |               |                 |           |         |                     |                |       |
| A2   | 3   |               |                 |           |         |                     |                |       |
| A3   | 1   |               |                 |           |         |                     |                |       |
| ...  |     |               |                 |           |         |                     |                |       |

The receiver's completion screen shows the transfer duration and average throughput; use
those figures and note the stopwatch time alongside.

## What to do with the results

1. Add the filled table to `artifacts/physical/RESULTS.md` with the date and the name of the
   person who ran it.
2. If the High performance profile fails on common devices, lower its QR version in
   `packages/qr/src/profiles.ts`, re-run `npm test` and regenerate the vectors if a test
   pins the profile.
3. If Compatibility fails anywhere reasonable, treat it as a defect.
4. Update section 6 of `FINAL_DELIVERY.md`, which currently says that no physical figures
   exist.

## Known things to watch for

- Phones lower the camera frame rate in dim rooms. The exposure gets longer and two
  consecutive codes blend; lowering the frame rate in Advanced settings helps.
- Glossy screens reflect lamps and windows. A reflection across the code stops decoding
  until the angle changes.
- Some phones focus slowly at short distances. Move back and let the code fill less of the
  frame rather than pressing closer.
- Display scaling other than 100% can make the browser draw fractional pixels. The sender
  snaps modules to whole device pixels, but an operating-system zoom on top can still blur
  them.

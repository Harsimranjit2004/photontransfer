# Receiving a file

Open **Receive** from the top of the page.

![The receive page before starting](../screenshots/receive-idle.png)

## 1. Start the camera

Press **Start camera**. The browser asks for permission to use the camera; allow it. Until you press the button the camera is off, and the page says so:
"The camera is off. Nothing is recorded or uploaded."

If nothing happens or you see an error, see [Troubleshooting](TROUBLESHOOTING.md#camera-problems).

### Choosing a camera

On a phone the back camera is used if there is one. If the device has more than one camera, a **Camera** list appears under the preview once scanning has
started. Pick another camera from it and scanning restarts with that one. **Restart** restarts the current camera.

### No camera?

Open **No camera? Use a recording** and choose a video file of a transmission (for example one filmed with a phone's camera app). It is decoded on your
device exactly like live camera input.

## 2. Point it at the code

![Scanning a transmission](../screenshots/receive-scanning.png)

Positioning matters more than anything else:

- **Fill the frame.** Get close enough that the code takes up most of the picture, with all four corners visible. Not so close that the camera cannot focus.
- **Keep parallel.** Face the screen squarely. At a steep angle the far side of the code shrinks and becomes unreadable.
- **Avoid glare.** Reflections of windows and lamps on the sender's screen hide parts of the code. Tilt the screen, move, or wipe it.
- **Hold steady.** Blur from a moving hand is the most common reason codes are missed. Rest the phone on something if you can.

A badge on the preview shows **SEARCHING** until a code is found, then **CODE LOCKED**, and a green outline is drawn around the code. Next to it you may see
the kind of code (for example "QR 22-L") and how many times per second the app is examining the picture ("scans/s").

You can start scanning at any time, even if the sender started long ago. You do not need to catch the beginning.

## 3. Watch the progress

Once a transmission is seen, a panel appears with:

- The **file name**, its size and type. If you joined part-way through, it first says "Transmission detected" and "Collecting frames until the file
  description comes round again"; the name appears within a couple of seconds.
- For an encrypted transfer, "Encrypted transfer" with a **LOCKED** badge and a password box. See [Encrypted transfers](ENCRYPTED_TRANSFERS.md).
- "Recovered ... of ... pieces" with a percentage and a bar. The file is cut into pieces; this counts how many the receiver can now work out. It reaches
  100% when the file is complete.
- An estimate of the form "Roughly ... left at the current pace". It changes with how steadily the camera sees the code.

### What the numbers mean

| Label          | Meaning                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Useful speed   | How fast the file is actually arriving, counting only codes that added something new                                                    |
| Elapsed        | Time since the first code was read                                                                                                      |
| Blocks         | Larger files are split into blocks that are solved one by one; this shows how many are finished                                         |
| Unique packets | Codes read that contributed to the file                                                                                                 |
| Duplicates     | Codes read that told the receiver nothing new: the same code seen twice, or a piece it had already worked out. Some of these are normal |
| Rejected       | Codes that were read but failed a check, usually from a blurred or partly hidden picture. A few are normal                              |

Below these, a line of the form "decode ... ms/frame (tracking)" shows how long the app takes to examine one picture. "tracking" means it has found the code and
is only looking at that part of the picture, which is faster.

Progress does not rise smoothly. It is normal for it to move in steps, and for the last few percent to take a little longer. Keep the camera on the code;
the sender keeps producing fresh codes and any of them can fill the gaps.

If you see "Another transmission is also in view", the camera can see a second sender. Its codes are ignored. Check that the file name shown is the one you
expect.

## 4. Save the file

![A completed transfer](../screenshots/receive-complete.png)

When everything has arrived the app rebuilds the file and checks it against a fingerprint (called a SHA-256 digest) that the sender announced. Only if it
matches do you see **File received and verified**, with the file's name, size, how long it took and the average speed.

Press **Save file**. Depending on the browser, you are asked where to save it or it goes to your downloads folder.

- The file is held in memory only. If you leave the page before saving, it is gone.
- PhotonTransfer never opens received files. Only open files from senders you trust.
- **Receive another** clears the result and gets ready for a new transfer.
- **Technical details** shows the session identifier, how many codes were useful, and the full fingerprint, which you can compare with the sender's copy if
  you want to be certain.

Tell the sender to press **Stop**. The sending device cannot tell by itself that you are done.

## If it fails

If the rebuilt file does not match the fingerprint, you see "The transfer could not be verified ... No file was saved. Start again and rescan." Nothing
faulty is ever saved. Press **Start again**.

**Cancel** stops the camera and discards what has been received so far.

If the page says a transmission "is larger than your receive limit", raise **Largest transmission to accept** in [Settings](SETTINGS_AND_PROFILES.md).

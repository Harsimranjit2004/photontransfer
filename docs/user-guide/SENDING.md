# Sending a file

Open **Send** from the top of the page.

![Reviewing a file before sending](../screenshots/send-review.png)

## 1. Choose what to send

Drag files onto the box that says "Drop files here, or choose them", or press **Choose files**.

- Any type of file works.
- If you pick several files they are sent together as one ZIP archive, named like `photon-3-files.zip`. The receiver unzips it afterwards.
- Each file appears in a list with its size and a **Remove** button. **Clear** removes them all.
- There is a size limit, 16 MiB unless you change it. If your files are over the limit the page says so. You can raise the limit in
  [Settings](SETTINGS_AND_PROFILES.md), but read [why large files take a long time](TROUBLESHOOTING.md#large-files-take-a-long-time) first.

## 2. Pick a transmission profile

The profile decides how dense the code is and how fast it changes.

- **Balanced** is the default and a good place to start with a laptop screen and a recent phone.
- **Compatibility** uses larger, coarser squares and changes more slowly. Use it if the receiver struggles.
- **High performance** is the densest and fastest. It needs a large sharp screen, a good camera and a steady hand.
- **Experimental** lets you set everything yourself.

Details are in [Settings and profiles](SETTINGS_AND_PROFILES.md). Your choice is remembered.

## 3. Decide whether to set a password

Under **Password (optional)** you can type a password to encrypt the transfer. Leave it empty to send unencrypted.

Without a password, anyone whose camera can see your screen can copy the file. The page reminds you of this. See [Encrypted transfers](ENCRYPTED_TRANSFERS.md).

## 4. Check the summary

Once a file is chosen, the panel at the bottom shows:

| Label          | Meaning                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------- |
| File size      | The size of what you chose                                                                      |
| To transmit    | What will actually be sent, after compression                                                   |
| Compression    | How much smaller compression made it, or "Off" if compressing would not help                    |
| Frames needed  | The minimum number of codes the receiver must capture                                           |
| Encryption     | "AES-256-GCM" if you set a password, otherwise "None"                                           |
| Estimated time | A rough guess. It assumes the camera misses a quarter of the codes. Real conditions vary a lot. |

The estimate also shows the shortest possible time, which is what you would get if the camera caught every single code.

## 5. Start

Press **Start transmission**. The animated code appears.

![A transmission in progress](../screenshots/send-live.png)

- Press **Full screen** in the row of buttons beside the code. A bigger code is easier to read. In full-screen mode a small bar appears with **Exit full
  screen** and **Pause**.
- Turn the screen brightness all the way up. Turn off night mode or blue-light filters.
- Keep the screen still and free of reflections.
- The screen is kept awake while transmitting, where the browser allows it.

Now hold the receiving device's camera up to the code. See [Receiving](RECEIVING.md).

## While it is running

The sending device cannot see the receiver. Light only travels one way, so the sender has no idea whether anything is being received. Everything on this
page describes what the screen has shown, not what has arrived.

- **LIVE** or **PAUSED** shows the state. **Pause** freezes the code; **Resume** continues from the same place.
- The bar marked "First pass of the file (estimate)" fills as the screen works through the file once. After that it reads "Sending repair frames" with a
  percentage of extra. Repair frames are spare pieces: any of them can stand in for any piece the camera missed. The sender keeps making new ones for as
  long as you let it run.
- **Elapsed** and **Frames shown** count time and codes since you started.
- **Frame rate** is how many codes per second the screen is actually managing, next to the target. If it is well below the target, this device is too slow
  for the profile; pick a lower one.
- **Payload rate** is how much data the screen is putting out. The receiver will get less than this, because it misses some codes.
- **Frame kind** says what the current code carries: `manifest` (the file's description, repeated regularly), `source` (a piece of the file) or `repair`.
- **Session** is a random identifier for this transmission. The receiver shows the same one.

## When to stop

Watch the receiving device. When it shows **File received and verified**, press **Stop** on the sender.

There is no harm in letting the sender run longer. If you prefer, **Advanced settings** has a **Stop automatically** option that ends the transmission after
the screen has shown 1.5, 2 or 4 times the file's worth of codes.

After stopping, the page shows "Transmission stopped after ... frames". You can press **Start transmission** again to send the same file to someone else.
A receiver can also join a transmission that is already running; it does not need to see the beginning.

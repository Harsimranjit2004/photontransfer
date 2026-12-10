# Settings and profiles

There are two places where you can change how PhotonTransfer behaves:

- The **Send** page: the transmission profile and the **Advanced settings** for a transfer.
- The **Settings** page: appearance, receiving, sending limits, privacy and offline use.

Everything you change is remembered in this browser only. Nothing is sent anywhere.

Only the sender chooses how the code looks. The receiver adapts to whatever it sees, so the receiving device needs no matching setting.

## Transmission profiles

A profile sets two things: how much data is packed into each code (denser codes have smaller squares and are harder to read) and how many codes are shown
per second.

| Profile          | Code size         | Codes per second | Data in each code | Use it when                                                                        |
| ---------------- | ----------------- | ---------------- | ----------------- | ---------------------------------------------------------------------------------- |
| Compatibility    | 65 x 65 squares   | 8                | 271 bytes         | Older cameras, small screens, longer distances, or whenever the others do not work |
| Balanced         | 105 x 105 squares | 12               | 987 bytes         | A laptop screen and a recent phone. The default                                    |
| High performance | 145 x 145 squares | 15               | 1936 bytes        | A large sharp screen, a good camera and a steady hand                              |
| Experimental     | You choose        | You choose       | Depends           | Testing and research                                                               |

Under each profile the Send page shows a line like "QR 22-L / 12 fps / ... max". "QR 22-L" is the technical name of the code size and its error-correction
level. The "max" figure is a ceiling: what would get through if the camera caught every code. Real cameras miss some, so expect less.

These profiles were chosen using software simulation. They have not been tested on physical devices, so treat them as starting points. If one does not work
with your screen and camera, drop to the one above it in the table.

## Advanced settings (Send page)

Open **Advanced settings** below the password box.

### Always available

| Setting              | Choices                                                                            | What it does                                                                                                                                                                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Transport            | RLF fountain code (recommended), LT fountain code, Sequential repeat (baseline)    | How missed codes are made up for. The fountain codes produce spare pieces, any of which can replace any missed piece. Sequential repeat just shows the file over and over; the receiver must wait for each missed piece to come round again. Leave it on RLF |
| Block size (symbols) | 16 to 8192, default 1024                                                           | Big files are split into blocks of this many pieces. Larger blocks cost the receiver more memory and processing                                                                                                                                              |
| Compression          | Automatic (only if it helps), Off, Always DEFLATE                                  | Automatic compresses the file when that saves at least 3%. Already-compressed files such as photos, video and ZIPs are sent as they are                                                                                                                      |
| Stop automatically   | Never (until I stop it), After 1.5x the file, After 2x the file, After 4x the file | Ends the transmission by itself after the screen has shown that many times the file's worth of codes                                                                                                                                                         |

### Only with the Experimental profile

| Setting           | Choices                                                     | What it does                                                                                                                           |
| ----------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| QR version (1-40) | 1 to 40                                                     | The size of the code. Higher means more data per code and smaller squares                                                              |
| Error correction  | L - 7% (most data), M - 15%, Q - 25%, H - 30% (most robust) | How much of each code is spent on correcting misread squares. More correction leaves less room for data                                |
| Frame rate (fps)  | 1 to 60                                                     | Codes shown per second. Keep it at or below half the camera's frame rate (most cameras record 30 per second)                           |
| Frame encoding    | Binary (byte mode), Base45 (alphanumeric mode)              | How data is written into the code. Binary is the default. Base45 holds about 3% less but can be read by scanners that only return text |

If the combination cannot work, a message explains why. For example a very small code with strong error correction "holds too little data per frame", and
you are asked to use a higher version or lower error correction.

## The Settings page

![The Settings page](../screenshots/settings.png)

### Appearance

| Setting | Choices                       | Notes                                                                     |
| ------- | ----------------------------- | ------------------------------------------------------------------------- |
| Theme   | Match the device, Light, Dark | The transmitted code is always black on white, whichever theme you choose |

### Receiving

| Setting                              | Choices                                                               | Notes                                                                                                                                                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Camera resolution                    | 720p (faster decoding), 1080p (dense codes, longer distance)          | 1080p gives the app more detail to work with but each picture takes longer to examine. Try it if dense codes will not lock                                                                                                           |
| Decoder effort                       | Thorough (rotated and blurry codes), Fast (clean, upright codes only) | Thorough is the default. Fast examines more pictures per second but gives up sooner on difficult ones                                                                                                                                |
| Largest transmission to accept (MiB) | 1 to 1024, default 64                                                 | Protects your device's memory. Larger transmissions are ignored, and the Receive page tells you when that happens. The limit applies to the amount transmitted; a compressed file may expand to at most four times this once rebuilt |

Receiving settings take effect the next time you start the camera.

### Sending

| Setting                                 | Choices               | Notes                                                                                                                                                 |
| --------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Largest file to send (MiB)              | 1 to 1024, default 16 | A guard against starting a transfer that would take hours                                                                                             |
| Frames missed, for time estimates (%)   | 0 to 90, default 25   | Only affects the "Estimated time" on the Send page. Raise it if your transfers take longer than estimated                                             |
| File description repeats every (frames) | 2 to 500, default 23  | How often the code carrying the file's name and details is shown. Lower lets a receiver that joins late get started sooner; higher wastes fewer codes |

### Privacy

| Setting                                 | Notes                                                                                                                                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep a list of transfers on this device | Off by default. When on, the app remembers the name, size, time and direction of each transfer, up to the 50 most recent. Never the contents. The list is shown here. Turning the option off also deletes the list |
| **Clear history**                       | Deletes the list. Deletes the list while leaving the option on                                                                                                                                                     |

Received files themselves are never stored by the app. They are held in memory until you save them and are discarded when you leave the page.

### Offline use

This section shows whether the app is saved on this device (the same message as at the bottom of every page) and how to install it.

| Button                       | What it does                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Remove offline copy**      | Deletes the saved app from this browser. It is downloaded again the next time you open it while online |
| **Restore default settings** | Puts every setting, including the profile and advanced settings, back to its original value            |

## Suggested starting points

| Situation                                    | Try                                                                        |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| First attempt                                | Balanced, everything else untouched                                        |
| The receiver never shows CODE LOCKED         | Compatibility; full screen; maximum brightness; or 1080p camera resolution |
| Locked, but progress is slow                 | Compatibility, or Experimental with a lower frame rate                     |
| Sender's frame rate is well below its target | A lower profile: the sending device cannot keep up                         |
| Large monitor and a recent phone on a stand  | High performance                                                           |

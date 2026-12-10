# Troubleshooting

Quick index:

- [Camera problems](#camera-problems)
- [The page must be on HTTPS](#the-page-must-be-on-https)
- [The code will not scan](#the-code-will-not-scan)
- [The transfer is slow or stalls](#the-transfer-is-slow-or-stalls)
- [Large files take a long time](#large-files-take-a-long-time)
- [Messages and what they mean](#messages-and-what-they-mean)
- [Offline and installation problems](#offline-and-installation-problems)

## Camera problems

### "Camera access was blocked"

The browser was told not to let this site use the camera, either by you earlier or by a device setting. Allow it, then press **Start camera** again (reload
the page if the browser asks you to). Where the setting lives depends on the browser, and the exact wording changes between versions:

| Browser                      | Where to look                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome or Edge on a computer | Click the icon at the left end of the address bar (a padlock or sliders), then Site settings, and set Camera to Allow                                                     |
| Chrome on Android            | Tap the icon at the left of the address bar, then Permissions, then Camera. Also check Android's own Settings, Apps, Chrome, Permissions                                  |
| Safari on iPhone or iPad     | Tap the page menu in the address bar (shown as "aA" or a similar icon), then Website Settings, and set Camera to Allow. Also check the Settings app, under Safari, Camera |
| Safari on a Mac              | Safari menu, Settings for This Website, and set Camera to Allow. Also check System Settings, Privacy and Security, Camera                                                 |
| Firefox                      | Click the padlock in the address bar and clear the blocked camera permission, then try again                                                                              |

If you opened the page from inside another app (a chat or social media app), that app's built-in browser may block the camera altogether. Open the page in
Safari, Chrome or Firefox directly.

### "No usable camera was found on this device"

The device has no camera, it is disconnected, or it is disabled. On a computer, check that the webcam is plugged in and not switched off by a physical
shutter or a privacy key.

### "The camera is in use by another app, or could not be started"

Close video-call apps, other camera apps, and other browser tabs that are using the camera. Then press **Start camera** again.

### The wrong camera is showing

Once scanning has started, choose another camera from the **Camera** list below the preview. The list only appears when the device has more than one camera.

### No camera at all

Film the sender's screen with any camera, move the video file to this device, and use **No camera? Use a recording** on the Receive page.

## The page must be on HTTPS

If you see "The camera is only available on secure pages. Open PhotonTransfer over HTTPS, or on localhost", the page was opened over plain `http://` from
another machine. Browsers do not allow camera access there. This is a browser rule and cannot be switched off in the app.

- If you are running PhotonTransfer from your own computer, use `npm run serve:https` and open the `https://` address it prints. You will need to accept a
  certificate warning once. See [Getting started](GETTING_STARTED.md#using-a-phone-on-the-same-network).
- If someone hosts it for you, use the `https://` address.

Sending does not need a camera, but offline use and installation need HTTPS as well.

## The code will not scan

The preview stays on **SEARCHING** and never shows **CODE LOCKED**. The camera cannot make out the individual squares. Try these in order:

1. **Make the code bigger.** On the sender press **Full screen**. If the sender is in a small browser window, enlarge the window.
2. **Raise the brightness** of the sending screen to maximum. Turn off night mode and blue-light filters.
3. **Move the camera** so the code fills most of the picture with all four corners visible. If the picture is blurry you are too close; back off a little.
4. **Remove glare.** Tilt the screen away from windows and lamps. Clean the screen and the camera lens.
5. **Face the screen squarely** rather than from the side.
6. **Use a lower profile.** On the sender, switch from High performance to Balanced, or from Balanced to Compatibility. Lower profiles use bigger squares.
7. **Raise the camera resolution.** On the receiver, in Settings, set Camera resolution to 1080p, then start the camera again.
8. Make sure **Decoder effort** in Settings is on Thorough.

Dense codes need a lot from both the screen and the camera. If High performance does not lock, that is not a fault; use a lower profile.

## The transfer is slow or stalls

### It says CODE LOCKED but progress crawls

The camera is reading some codes but missing most of them, usually because the code changes while the camera is part-way through taking a picture, or
because of motion blur.

- Hold the receiving device still. Prop it against something.
- Use the Compatibility profile, which changes more slowly.
- Or choose Experimental on the sender and lower **Frame rate (fps)**.
- On the sender, compare **Frame rate** with its target. If the sender cannot reach its own target, the sending device is too slow for this profile.

### Progress stops just short of 100%

Keep scanning. The last few pieces need a few more codes, and the sender keeps producing fresh ones. If the sender has **Stop automatically** set, it may
have stopped; press **Start transmission** again. The receiver keeps what it has as long as you do not cancel or leave the page, and the sender has not
changed the file, password or settings.

If the sender is using the **Sequential repeat** transport, the receiver has to wait for each specific missing piece to be shown again, which can take a
full pass of the file. Switch the sender to **RLF fountain code** in Advanced settings and start again.

### "Transmission detected" but no file name

The receiver joined part-way through and is waiting for the code that carries the file's description. It is repeated every couple of seconds. Keep the code
in view.

### The numbers under Duplicates or Rejected keep rising

Some of each is normal. A steadily rising **Rejected** count means codes are being read badly: improve focus, lighting and steadiness. A high
**Duplicates** count with slow progress means the camera keeps seeing the same code; this is harmless.

### The sender was paused or interrupted

Press **Resume**. The receiver carries on from where it was. Nothing needs to be restarted.

## Large files take a long time

This is the honest limit of the method, not a fault.

A screen and a camera make a slow link. Each code holds a few hundred to a couple of thousand bytes, the screen shows somewhere around ten of them a second,
and the camera misses some. That adds up to kilobytes per second. A cable or Wi-Fi carries thousands of times more.

In practice:

- Text, documents, keys, configuration files and small images move in seconds.
- A megabyte takes minutes.
- Tens of megabytes take a very long time, during which both devices must stay put and awake.

The Send page shows an **Estimated time** before you start. It is a rough guess. The send limit (16 MiB by default) exists to stop a very long transfer being started
by accident. You can raise it in Settings if you really want to.

What helps:

- Send less. Remove what is not needed; resize photos first.
- Leave **Compression** on Automatic. Text and documents shrink considerably. Photos, video and ZIP files are already compressed and will not shrink.
- Use the highest profile that scans reliably with your two devices. A faster profile that the camera keeps missing is slower than a modest one it reads
  every time.
- Use a stand for the receiving device.

The speeds measured for this project come from software simulation and from an automated browser test with a virtual camera. Nothing has been measured with
physical phones or screens, so there are no promised figures for your devices. The measurements that do exist are in `artifacts/benchmarks/SUMMARY.md` and
`docs/research/RESEARCH_REPORT.md`.

## Messages and what they mean

| Message                                                                 | What to do                                                                                                                                          |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| "That password is not correct."                                         | Type it again. Passwords are case-sensitive. Scanning carries on in the meantime                                                                    |
| "All data received - enter the password to finish"                      | Everything has arrived. Enter the password and press **Unlock**                                                                                     |
| "The transfer could not be verified ... No file was saved."             | The rebuilt file failed its check and was thrown away. Press **Start again** and rescan. If it keeps happening, check nobody else's code is in view |
| "This transmission is larger than your receive limit ... being ignored" | Raise **Largest transmission to accept** in Settings, then start the camera again                                                                   |
| "Another transmission is also in view."                                 | The camera can see two senders. Point it at only one, and check the file name                                                                       |
| "These files total ..., above the ... limit."                           | The files are over the send limit. Send less, or raise **Largest file to send** in Settings                                                         |
| "QR version ... holds too little data per frame"                        | An Experimental combination that cannot work. Raise the QR version or lower the error correction                                                    |
| "That recording could not be played in this browser"                    | The browser cannot play that video format. Try another browser, or convert the video                                                                |
| "Page not found"                                                        | The address is wrong. Press **Back to start**                                                                                                       |

## Offline and installation problems

Check the line at the bottom of the page.

- **"Saving for offline use..." never changes.** Reload while connected. The app needs to download all its files once.
- **"Offline cache unavailable in this browser or on this connection".** The page is not on HTTPS or localhost, or you are in a private browsing window
  that does not allow it.
- **"Could not save for offline use".** The browser refused to store the app. This can happen with the self-signed certificate used by
  `npm run serve:https`. The app still works while connected.
- **"Development server (offline cache disabled)".** You are running `npm run dev`. Use `npm run build` and `npm run preview` or `npm run serve:https`.
- **The app seems stuck on an old version.** In Settings, press **Remove offline copy**, then reload while online.
- **Settings are behaving strangely.** In Settings, press **Restore default settings**.

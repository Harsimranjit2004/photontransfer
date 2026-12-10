# Getting started

PhotonTransfer moves a file from one device to another using only a screen and a camera. One device shows a rapidly changing QR code; the other watches it
through its camera and rebuilds the file. No Wi-Fi, Bluetooth, cable, account or internet connection is involved in the transfer.

It is a web app. You open it in a browser, and once it has loaded you can install it and use it with no connection at all.

![The start page](../screenshots/home-light.png)

## What you need

- Two devices. The sender needs a screen. The receiver needs a camera.
- A recent browser on each: Chrome, Edge, Safari or Firefox.
- The app open on both. Each device needs to load it once while it can reach wherever the app is hosted.

Be realistic about speed. Light from a screen to a camera carries kilobytes per second, not megabytes. Text, documents, keys and small images move in
seconds. A megabyte takes minutes. See [Troubleshooting](TROUBLESHOOTING.md#large-files-take-a-long-time).

## Running it on your own computer

You need [Node.js](https://nodejs.org) version 22.18 or newer.

```sh
npm install
npm run dev
```

Open the address it prints (normally `http://localhost:5173`). This is the development version: it works for sending and receiving on that computer, but it
does not save itself for offline use. The line at the bottom of the page says "Development server (offline cache disabled)".

For the real, installable version:

```sh
npm run build
npm run preview
```

and open `http://localhost:4173`.

## Using a phone on the same network

Browsers only allow camera access on secure (HTTPS) pages, or on `localhost`. A phone opening your computer's address over plain `http://` will not be
allowed to use its camera. To get round this, PhotonTransfer includes a small HTTPS server:

```sh
npm run build
npm run serve:https
```

It prints one or more addresses like `https://192.168.1.20:8443/`. Open that address on the phone (both devices must be on the same network).

**You will see a certificate warning.** The server creates its own certificate the first time it runs, and no authority has signed it, so the browser cannot
vouch for it. This is expected. Choose the option to continue ("Advanced", then "Proceed", or "Show details", then "visit this website", depending on the
browser). Only do this on a network you trust.

Notes:

- This needs the `openssl` command, which macOS and most Linux systems already have.
- To use a different port: `npm run serve:https -- --port 9000`.
- The server only hands out the app's files. Your transfers never pass through it.
- Some browsers refuse to save a site for offline use when they do not trust its certificate. If so, the line at the bottom of the page will say "Could not
  save for offline use" or "Offline cache unavailable in this browser or on this connection". Transfers still work while the phone can reach your computer.
  For lasting offline use, put the built app (the `apps/web/dist` folder) on any ordinary HTTPS web host.

## Hosting it somewhere

After `npm run build`, the folder `apps/web/dist` contains the whole app as plain files. Copy it to any static web host that serves HTTPS. It works from
any folder path. There is nothing to configure and no server software to run.

A `Dockerfile` is included that builds the app and serves it with nginx on port 8080 over plain HTTP. Put it behind something that provides HTTPS if phones
need to reach it.

## Installing the app and using it offline

Look at the line at the bottom of every page. It tells you whether the app has saved itself on this device:

| It says                                                         | Meaning                                                                             |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Saving for offline use...                                       | Still downloading its files. Wait a moment.                                         |
| Ready to work offline                                           | Everything is saved. You can disconnect, and the app will still open and work.      |
| Development server (offline cache disabled)                     | You are using `npm run dev`. Use the built version instead.                         |
| Offline cache unavailable in this browser or on this connection | The page is not on HTTPS or localhost, or the browser does not support offline apps |
| Could not save for offline use                                  | Saving failed. Check the connection and reload.                                     |

Once it says **Ready to work offline**, you can install it so it opens like any other app:

- **Chrome or Edge on a computer:** use the install icon in the address bar.
- **iPhone or iPad:** tap Share, then Add to Home Screen.
- **Android:** open the browser menu, then Install app.

After that the app opens with no connection. Installing is optional: a normal browser tab works offline too once the line says it is ready.

To remove the saved copy, go to Settings, Offline use, and press **Remove offline copy**.

## Your first transfer

1. On the sending device open **Send**, choose a small file, and press **Start transmission**. See [Sending](SENDING.md).
2. On the receiving device open **Receive** and press **Start camera**. Point it at the code. See [Receiving](RECEIVING.md).
3. When the receiver shows "File received and verified", press **Save file** there, and **Stop** on the sender.

You need two devices for this: a computer's own webcam cannot normally see its own screen.

## More

- [Sending](SENDING.md)
- [Receiving](RECEIVING.md)
- [Settings and profiles](SETTINGS_AND_PROFILES.md)
- [Encrypted transfers](ENCRYPTED_TRANSFERS.md)
- [Troubleshooting](TROUBLESHOOTING.md)
- [The Lab](LAB.md)

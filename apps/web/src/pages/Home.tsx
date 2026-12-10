import { utf8 } from "@photon/core";
import { encodeFrame } from "@photon/qr";
import { useMemo } from "react";
import { QrCanvas } from "../components/QrCanvas.tsx";

export function Home() {
  const art = useMemo(() => encodeFrame(utf8("PhotonTransfer: files as light. No network required."), { ecc: "M", version: 4, encoding: "binary" }), []);
  return (
    <div className="stack lg">
      <section className="hero">
        <div className="stack">
          <p className="eyebrow">Offline optical file transfer</p>
          <h1>Send a file with nothing but a screen and a camera.</h1>
          <p className="lede">
            PhotonTransfer turns any file into a stream of animated QR codes. Another device reads them through its camera and rebuilds the file, byte for byte.
            No Wi-Fi, Bluetooth, cable, cloud or account.
          </p>
          <div className="row">
            <a className="btn primary big" href="#/send" data-testid="go-send">
              Send a file
            </a>
            <a className="btn big" href="#/receive" data-testid="go-receive">
              Receive a file
            </a>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <QrCanvas modules={art.modules} size={art.size} box={260} label="Decorative QR code" />
        </div>
      </section>

      <section className="stack" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <ol className="steps" style={{ padding: 0, margin: 0 }}>
          <li>
            <h3>Pick a file</h3>
            <p className="small muted">It is hashed, compressed if that helps, and optionally encrypted, all on your device.</p>
          </li>
          <li>
            <h3>Show the codes</h3>
            <p className="small muted">The file becomes an endless stream of QR frames. Any frame can stand in for any missed one.</p>
          </li>
          <li>
            <h3>Point a camera</h3>
            <p className="small muted">The receiver collects frames in any order, starting whenever it likes, until it has enough.</p>
          </li>
          <li>
            <h3>Verify and save</h3>
            <p className="small muted">The rebuilt file must match the sender's SHA-256 digest before you are offered it.</p>
          </li>
        </ol>
      </section>

      <section className="grid2">
        <div className="panel stack sm">
          <h3>Works with no connection</h3>
          <p className="small muted">
            Once this page has been opened (or installed) it runs entirely from your device's storage. The transfer itself is light travelling from a screen to
            a lens: there is nothing to pair and nothing to route. The status line at the bottom of the page says when the app is ready to be used offline.
          </p>
        </div>
        <div className="panel stack sm">
          <h3>Private by construction</h3>
          <p className="small muted">
            Files and camera frames are processed locally and never uploaded. There are no accounts, analytics or third-party requests. Anything shown on a
            screen can be filmed by a bystander, so add a password to encrypt sensitive files.
          </p>
        </div>
        <div className="panel stack sm">
          <h3>Any kind of file</h3>
          <p className="small muted">
            Documents, images, audio, video, archives, source code, datasets, or raw binary data. Select several files and they travel as one ZIP. Optical links
            are slow compared with radio: this is at its best for files up to a few megabytes.
          </p>
        </div>
        <div className="panel stack sm">
          <h3>Built to be studied</h3>
          <p className="small muted">
            The <a href="#/lab">Lab</a> exposes the protocol: compare erasure codes under simulated loss, watch a fountain code recover, inspect packet headers
            and measure this device's encode and decode speed.
          </p>
        </div>
      </section>

      <section className="row">
        <a className="btn quiet" href="#/help">
          Help and troubleshooting
        </a>
        <a className="btn quiet" href="#/settings">
          Settings
        </a>
      </section>
    </div>
  );
}

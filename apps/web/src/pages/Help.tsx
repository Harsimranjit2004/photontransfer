export function Help() {
  return (
    <div className="stack lg" style={{ maxWidth: 780 }}>
      <div className="stack sm">
        <p className="eyebrow">Help</p>
        <h2>Using PhotonTransfer</h2>
      </div>

      <section className="stack sm">
        <h3>Sending</h3>
        <ol className="ticks">
          <li>
            Open <a href="#/send">Send</a> and choose one or more files.
          </li>
          <li>Pick a profile. Start with Balanced; use Compatibility if the receiver struggles.</li>
          <li>Optionally set a password to encrypt the transfer.</li>
          <li>Press Start transmission and go full screen. Turn the screen brightness up.</li>
          <li>Stop when the receiving device shows "File received and verified". The sender cannot detect this itself.</li>
        </ol>
      </section>

      <section className="stack sm">
        <h3>Receiving</h3>
        <ol className="ticks">
          <li>
            Open <a href="#/receive">Receive</a> and press Start camera. Allow camera access when asked.
          </li>
          <li>Frame the code so it fills most of the picture with all four corners visible.</li>
          <li>Hold steady until progress reaches 100%. You may join a transmission that is already running.</li>
          <li>When the file is verified, press Save file.</li>
        </ol>
      </section>

      <section className="stack sm">
        <h3>Positioning the devices</h3>
        <ul className="ticks">
          <li>Face the screen squarely. Steep angles shrink the far side of the code.</li>
          <li>Get close enough that the code fills the frame, but far enough for the camera to focus.</li>
          <li>Rest the phone on something if you can. Motion blur is the most common cause of missed frames.</li>
          <li>Avoid glare: tilt the screen away from windows and lamps, and clean it.</li>
          <li>Use maximum screen brightness, and switch off night-shift or blue-light filters.</li>
        </ul>
      </section>

      <section className="stack sm">
        <h3>If the transfer is slow or stalls</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>What you see</th>
                <th>Try this</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>"Searching" never becomes "Code locked"</td>
                <td>Move closer, reduce glare, use the Compatibility profile, or raise camera resolution to 1080p in Settings.</td>
              </tr>
              <tr>
                <td>Locked, but progress crawls</td>
                <td>The camera is missing most frames: hold steadier, or lower the frame rate (Compatibility, or Experimental with fewer fps).</td>
              </tr>
              <tr>
                <td>Progress stops just short of 100%</td>
                <td>Keep scanning. The sender keeps producing new repair frames; a few more will finish it.</td>
              </tr>
              <tr>
                <td>"Transmission detected" but no file name</td>
                <td>The file description repeats every couple of seconds; keep the code in view.</td>
              </tr>
              <tr>
                <td>Wrong password message</td>
                <td>Re-enter it. Passwords are case-sensitive. Scanning carries on meanwhile.</td>
              </tr>
              <tr>
                <td>"Could not be verified"</td>
                <td>The rebuilt file failed its integrity check and was discarded. Start the receiver again and rescan.</td>
              </tr>
              <tr>
                <td>Sender frame rate reads well below target</td>
                <td>The sending device is too slow for this profile; choose a lower one.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="stack sm">
        <h3>Camera problems</h3>
        <ul className="ticks">
          <li>
            <strong>Permission blocked:</strong> allow the camera in the browser's site settings (the padlock or "aA" icon in the address bar), then reload.
          </li>
          <li>
            <strong>"Only available on secure pages":</strong> browsers expose cameras only over HTTPS or on localhost. Use the HTTPS address of your
            PhotonTransfer host.
          </li>
          <li>
            <strong>Wrong camera:</strong> choose another from the Camera list once scanning has started.
          </li>
          <li>
            <strong>Camera busy:</strong> close other apps or tabs that use it.
          </li>
          <li>
            <strong>In-app browsers</strong> (opened from a chat or social app) often block cameras. Open the page in Safari, Chrome or Firefox instead.
          </li>
        </ul>
      </section>

      <section className="stack sm">
        <h3>Encryption</h3>
        <p>
          With a password, the file and its name are encrypted with AES-256-GCM using a key derived from the password by PBKDF2-HMAC-SHA256 (600,000 iterations,
          fresh random salt per transfer). The receiver can enter the password as soon as the transmission is detected; a wrong password is reported immediately
          and nothing is decrypted.
        </p>
        <p className="note warn">
          Without a password there is no confidentiality: anyone who can film the screen can rebuild the file. Even with one, an observer still learns that a
          transfer happened and roughly how large it is, and can try guessing weak passwords offline.
        </p>
      </section>

      <section className="stack sm">
        <h3>What is realistic</h3>
        <p>
          An optical link carries kilobytes per second, not megabytes. Text, documents, keys, configuration files and small images move in seconds; a megabyte
          takes minutes. Speed depends on the screen, the camera, the distance and how steady the devices are.
        </p>
      </section>
    </div>
  );
}

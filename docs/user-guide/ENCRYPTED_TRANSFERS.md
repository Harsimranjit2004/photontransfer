# Encrypted transfers

## Why you might want one

A code on a screen can be read by any camera that can see it, not just the one you intend. Someone filming your screen from across the room, a security
camera, or a screen recorder can capture the whole transmission and rebuild the file with this same app.

**Without a password there is no privacy at all.** If the file is sensitive, set a password.

## Sending with a password

1. On the **Send** page, choose your file.
2. Type a password in **Password (optional)**.
3. Check that the summary shows **Encryption: AES-256-GCM**.
4. Press **Start transmission**. While it runs the page says "Encrypted. The receiver needs the password you set."
5. Tell the receiver the password some other way: say it quietly, or send it through a channel you already trust. Do not show it on the screen.

With a password, both the contents of the file and its name, type and exact size are hidden.

## Receiving with a password

1. On the **Receive** page, start the camera and point it at the code as usual.
2. The panel shows **Encrypted transfer** with a **LOCKED** badge and a **Password** box.
3. Type the password and press **Unlock**. You can do this straight away; scanning continues while you type.
4. If the password is right, the badge changes to **UNLOCKED** and the file's name and size appear.
5. If it is wrong you see "That password is not correct." Try again; passwords are case-sensitive. Nothing has been lost, and scanning carries on.
6. When all the data has arrived the file is decrypted, checked and offered for saving. If you have not unlocked it by then, the page says "All data
   received - enter the password to finish".

## Choosing a password

This matters more than usual. Someone who records your screen can take the recording away and try passwords against it on their own computer, as many as
they like, for as long as they like. Nothing in the app can slow them down beyond a fixed amount of work per guess. The only real protection is a password
that is hard to guess.

- Use a long passphrase: four or more unrelated words, or a long random string from a password manager.
- Do not use a password you use anywhere else.
- Use a new password for each sensitive transfer.
- The app warns you about passwords shorter than 8 characters, but 8 characters is not a target. Longer is better.

## What a password does and does not protect

Protected:

- The contents of the file.
- The file's name, type and exact size.
- Tampering. If anyone alters or replaces the data without knowing the password, the transfer fails and no file is saved.

Not protected:

- **That a transfer is happening,** when, and for how long.
- **Roughly how big the file is.** An observer can see how much data is being sent.
- **Weak passwords.** See above.
- **The password itself.** Anyone who learns the password and has a recording can read the file, now or later.
- **Your devices.** If the sending or receiving device is compromised, encryption on the screen does not help.

Also note that the receiving app will accept an unencrypted transmission just as readily as an encrypted one. If you were expecting to be asked for a
password and were not, stop and check with the sender before trusting the file.

## How it works, briefly

Your password is turned into an encryption key by a deliberately slow process (PBKDF2-HMAC-SHA256, 600,000 rounds) together with a fresh random value for
each transfer, so the same password never produces the same key twice. The file and its description are then encrypted with AES-256-GCM, a standard cipher
that also detects tampering. This all happens on your device using the browser's built-in cryptography. The technical description is in
`docs/security/THREAT_MODEL.md`.

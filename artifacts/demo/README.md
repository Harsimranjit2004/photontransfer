# Demonstration set and integrity results

Every file in `inputs/` was rendered to an animated QR code with `photon render`, read back with `photon scan` (the same ZXing-C++ decoder the web app uses) and compared with the original. No physical camera was involved.

| File | Category | Bytes | Profile | QR | Encrypted | Frames | Identical | SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| notes.txt | plain text | 60000 | compat | 12-M | yes | 110 | yes | `eb5cdba1da2877da...` |
| catalogue.json | JSON | 69826 | balanced | 22-L | no | 22 | yes | `d49251d6e0dd2233...` |
| readings.csv | CSV | 57383 | balanced | 22-L | no | 22 | yes | `43f59cb72b64025d...` |
| report.pdf | PDF (uncompressed streams) | 19198 | balanced | 22-L | no | 13 | yes | `478fec0db46e249a...` |
| photo.jpg | JPEG | 16402 | fast | 32-L | no | 15 | yes | `05e8faff77c5b74b...` |
| picture.png | PNG | 274197 | balanced | 22-L | no | 381 | yes | `bfcefe6701d5bce5...` |
| archive.zip | ZIP | 54581 | balanced | 22-L | no | 79 | yes | `02ebe23ce8ebd0c9...` |
| receiver.ts | source code | 16319 | balanced | 22-L | no | 12 | yes | `b1a5985c62e28168...` |
| random.bin | random (incompressible) | 50000 | balanced | 22-L | no | 73 | yes | `865b75bbb74e2539...` |
| zeros.bin | highly compressible | 200000 | balanced | 22-L | no | 5 | yes | `4cbbd9be0cba6858...` |
| empty.dat | empty file | 0 | balanced | 22-L | no | 4 | yes | `e3b0c44298fc1c14...` |
| naïve résumé (final) 最終版 #2.txt | unusual but valid name | 3000 | balanced | 22-L | no | 6 | yes | `5690be506af3addb...` |

Wrong password refused with no output written: yes.

The encrypted sample's password is `demo password 7`.

## Trying the animations

- Open any GIF in `animations/` full screen and point the PhotonTransfer receiver at it.
- `animations/report.pdf.balanced.720p.y4m` (not kept in git) is an uncompressed video for Chromium's fake camera:
  `chromium --use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-video-capture=<path>`.
- GIF timing has 10 ms resolution, so the played frame rate is rounded.

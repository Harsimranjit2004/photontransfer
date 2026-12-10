# POTP version 1 session lifecycle

This document describes how a session proceeds on each side. State names are those of the reference implementation (`packages/core/src/sender.ts`, `packages/core/src/receiver.ts`). Wire formats are in [PACKET_FORMAT.md](PACKET_FORMAT.md); the result codes mentioned here are listed in [ERROR_HANDLING.md](ERROR_HANDLING.md).

## 1. Sender

The sender has no protocol state machine. A session is prepared once and is then a pure function from a frame index to a packet.

### 1.1 Preparation

Performed once, in this order (SPECIFICATION.md section 4.1):

1. Validate the configuration: the manifest interval is an integer of at least 2; `symbolSize + 16` does not exceed the frame capacity.
2. Compute SHA-256 of the original file.
3. Decide on compression and produce the payload.
4. Choose the session id (random 32 bits unless fixed for testing).
5. If a non-empty password was given: choose a random 16-byte salt, set the ENCRYPTED flag and fix the KDF parameters.
6. Fix the manifest header fields; these are also the AES-GCM associated data.
7. Sanitise the file name and MIME type; shorten the name so that the manifest fits the frame capacity. Preparation fails if fewer than 8 bytes would remain for the name.
8. If encrypting: derive the key, encrypt the metadata (nonce 1) and the payload (nonce 2).
9. Serialise the manifest once. The same bytes are sent every time.
10. Partition the payload into blocks and symbols.

Any failure in preparation is a configuration error reported to the user; nothing is transmitted.

### 1.2 Transmission

The sender displays `frame(0), frame(1), frame(2), ...` at its chosen frame rate (SPECIFICATION.md section 8). Conceptually:

| Phase               | Frames                                                        | Content                                                                                                                                         |
| ------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Manifest beacons    | every frame index that is a multiple of the manifest interval | the manifest                                                                                                                                    |
| Systematic pass     | the first `Kt` data frames                                    | every source symbol once, in global order                                                                                                       |
| Repair (RLF, LT)    | all later data frames                                         | repair symbols in rounds of one per block, the starting block rotating pseudo-randomly per round, ESI increasing by one per round without bound |
| Repeat (sequential) | all later data frames                                         | the source symbols again, cyclically                                                                                                            |

There is no end of transmission in the protocol. The sender stops when the user stops it. Because `frame(n)` depends only on `n`, pausing, resuming and seeking need no additional state, and replaying earlier frames is harmless: receivers classify them as duplicates.

A session with `transferLength` 0 has no data frames; every frame is the manifest.

A new transfer, including a retransmission of the same file, is a new session with a new session id and, if encrypted, a new salt.

## 2. Receiver

### 2.1 States

| State       | Meaning                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------- |
| `idle`      | Nothing accepted yet.                                                                             |
| `buffering` | At least one DATA packet has been buffered; no manifest has been adopted.                         |
| `receiving` | A manifest has been adopted (the active session); blocks are being decoded.                       |
| `assembled` | Every block is decoded. Waiting for finalisation and, for an encrypted session, for the password. |
| `verified`  | Finalisation succeeded: the SHA-256 digest matched. The file is available. Terminal.              |
| `failed`    | An integrity check failed. Terminal.                                                              |

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> buffering: DATA packet buffered (no manifest yet)
    idle --> receiving: manifest adopted
    buffering --> receiving: manifest adopted, buffered packets replayed
    receiving --> assembled: last block decoded (immediately if there are no blocks)
    assembled --> verified: finalize succeeds (SHA-256 matches)
    assembled --> failed: finalize fails (GCM tag, inflate, length or SHA-256)
    receiving --> failed: unlock finds authentic but unacceptable metadata
    assembled --> failed: unlock finds authentic but unacceptable metadata
    verified --> [*]
    failed --> [*]
```

A receiver instance handles one session. It never returns from `verified` or `failed`, and it never switches to another session once a manifest has been adopted. Receiving another transfer requires a new receiver instance.

### 2.2 Processing of each incoming packet

For every packet extracted from an optical frame, in this order:

1. Parse and validate (PACKET_FORMAT.md section 1.1). On failure the packet is `rejected` with the parser's error code and nothing else happens.
2. Session filter. The packet is `foreign` if the receiver was pinned to a session id and the packet has a different one, or if a manifest has been adopted and the packet has a different session id.
3. If it is a MANIFEST:
   - no active session yet: try to adopt it (section 2.3);
   - active session and the packet is byte-for-byte identical to the adopted manifest: `manifest-repeat`;
   - active session and the bytes differ: `rejected` with reason `conflict`. The adopted manifest stays in force.
4. If it is a DATA packet and there is no active session: buffer it (section 2.4).
5. If it is a DATA packet for the active session: validate it against the manifest and hand it to the block decoder (section 2.5).

Processing a packet never raises an error to the caller; every outcome is a status.

### 2.3 Adopting a manifest

The first manifest that passes the following checks becomes the active session ("first manifest wins"):

1. `transferLength` does not exceed `maxTransferBytes`; otherwise `rejected`, reason `over-limit`.
2. If the session is not encrypted, the metadata structure is decoded (`rejected`, reason `malformed`, on failure) and checked: `originalLength` does not exceed `maxFileBytes` (otherwise `rejected`, reason `over-limit`), and, if the session is not compressed, `originalLength` equals `transferLength` (otherwise `rejected`, reason `malformed`). For an encrypted session the metadata cannot be read yet; the same two checks are made when the password is supplied (section 2.7).
3. The working memory the block decoders would need, computed from the manifest fields alone (SPECIFICATION.md section 12), does not exceed `maxDecoderBytes`; otherwise `rejected`, reason `over-limit`. This check applies to encrypted and clear sessions alike.

All three checks are made before anything is allocated for the session.

A rejected manifest leaves the receiver in its previous state (`idle` or `buffering`); a later manifest, of the same or another session, can still be adopted.

On adoption the receiver:

- stores the manifest bytes for later comparison;
- computes the block plan (the per-block decoders are created lazily, when the first packet of a block arrives);
- enters `receiving`, and immediately `assembled` if the plan has no blocks;
- discards the buffers of all other sessions;
- replays the buffered DATA packets of the adopted session through the normal DATA path (section 2.5), in arrival order.

The result of the manifest packet itself is `manifest`.

### 2.4 DATA packets before the manifest

A receiver that starts mid-stream usually sees DATA packets before a manifest. It cannot validate them against session parameters yet, so it keeps the raw packets:

- Packets are grouped by session id. At most `maxSessions` (default 4) sessions are buffered. A DATA packet of a further session is not stored and is reported as `foreign`.
- Per session, at most `maxPendingPackets` (default 4096) packets and `maxPendingBytes` (default 8,388,608) bytes of whole packets are stored. A packet that would exceed either bound is `rejected`, reason `overflow`, and is lost; earlier packets are kept.
- A stored packet is reported as `buffered`. The first one moves the receiver from `idle` to `buffering`.
- Only parser-level validation (length, magic, version, CRC, payload at most 4096 bytes) has been applied to buffered packets. Symbol size, block number and ESI are checked at replay. Buffered packets are not deduplicated.
- At replay each packet is classified exactly as if it had just arrived; the individual results are counted in the receiver's statistics but not returned to the caller.

With the reference sender schedule and a lossless channel, a late joiner waits at most one manifest interval for the manifest. If the manifest itself is lost repeatedly, the buffer can fill; packets rejected with `overflow` are not recoverable from the buffer, but with a coded transport the symbols they carried are replaceable by any later repair symbols.

### 2.5 DATA packets of the active session

Checks, in order:

1. Payload length equals `symbolSize`; otherwise `rejected`, reason `bad-length`.
2. `block` is below the block count; otherwise `rejected`, reason `bad-block`.
3. Sequential transport only: `ESI` is below `K[block]`; otherwise `rejected`, reason `bad-esi`.
4. If the state is not `receiving` (that is `assembled`, `verified` or `failed`): `redundant`.
5. If the block is already decoded: `redundant`.
6. Otherwise the block decoder classifies the symbol as `useful`, `redundant` or `duplicate`.

When a block completes, the count of finished blocks is increased; when it reaches the block count the receiver enters `assembled`.

### 2.6 Duplicate detection

Each block decoder remembers which ESIs it has processed:

- one bit per source ESI (`ESI < K`);
- a set of repair ESIs, limited to `4*K + 1024` entries per block. When the set is full, further repair ESIs are still decoded but no longer remembered.

A packet whose ESI is remembered is `duplicate` and is not processed again. Repetition is expected: the sequential transport repeats by design, a camera commonly captures the same displayed frame more than once, and a sender may loop or be rewound.

Classification by decoder:

| Decoder                        | `useful`                                      | `redundant`                                                                                   | `duplicate`                  |
| ------------------------------ | --------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------- |
| Sequential                     | new source symbol                             | (not produced for valid ESIs)                                                                 | source symbol already stored |
| Gaussian elimination (RLF, LT) | increases the rank of the block               | linearly dependent on symbols already held                                                    | ESI already processed        |
| Peeling (LT, optional)         | resolves or may later resolve a source symbol | all neighbours already known, or the store of unresolved symbols is full (`3*K + 64` entries) | ESI already processed        |

A repair ESI that repeats after the remembered set is full is processed again; with Gaussian elimination it is then reported as `redundant`, which has the same effect.

### 2.7 Password unlock

For an encrypted session the receiver exposes an unlock operation that takes a password. It may be invoked as soon as the manifest has been adopted, in parallel with reception, and any number of times.

1. Derive the key from the password and the manifest's salt and iteration count (SPECIFICATION.md section 9.1).
2. Decrypt the metadata ciphertext with nonce 1 and the manifest's associated data.
3. If GCM authentication fails, the result is "wrong password". The receiver state does not change and the user may try again.
4. If authentication succeeds, decode the metadata structure and apply the checks of section 2.3 step 2. If the structure authenticates but cannot be decoded, or a check is violated, the receiver moves to `failed` and the unlock operation reports an integrity error: the tag verified, so the sender really produced metadata this receiver cannot accept, and another password cannot help.
5. On success the key and the metadata are retained. The file name, MIME type and size become available, and the session is no longer locked.

Reception of DATA packets does not depend on the password: an encrypted session reaches `assembled` with or without it. Until unlocked, the file description is unavailable and finalisation is refused with "password required", which is not a state change.

### 2.8 Finalisation

Finalisation is allowed only in the `assembled` state, and for an encrypted session only after a successful unlock. Steps:

1. Allocate `transferLength` bytes and copy the source symbols of every block in block order, truncating the last symbol.
2. Encrypted session: decrypt the payload with nonce 2 and the manifest's associated data. A tag failure is an integrity error.
3. Compressed session: inflate to exactly `originalLength` bytes; any deviation is an integrity error. Uncompressed session: the length must equal `originalLength`.
4. Compute SHA-256 and compare it with the digest from the metadata. A mismatch is an integrity error.
5. Success: state `verified`. The result carries the sanitised file name, the sanitised MIME type, the bytes and the digest. Decoder memory is released. Repeating finalisation returns the same result.

Any integrity error moves the receiver to `failed`, records the error message and releases decoder memory. Nothing is returned. The session cannot be retried on the same receiver instance, because the decoders no longer exist and the offending symbol cannot be identified.

In `assembled`, `verified` and `failed`, packets continue to be parsed and counted: manifests are `manifest-repeat` or `conflict`, valid DATA packets of the session are `redundant`, other sessions are `foreign`.

## 3. Scenarios

### 3.1 Late join

A receiver that starts watching at an arbitrary frame buffers DATA packets (`buffering`), adopts the next manifest, replays the buffer and continues. With RLF or LT it does not matter which symbols were missed: any set of received symbols whose coefficient vectors reach rank `K[b]` in every block completes the transfer. With the sequential transport the receiver must see each source symbol at least once and therefore waits for the cycle to come round to the symbols it missed.

### 3.2 Frame loss and reordering

Lost frames need no action. Packets may arrive in any order; a DATA packet is self-describing through `(session, block, ESI)`.

### 3.3 Overlapping and foreign sessions

Several senders may be in view, or the user may point the camera at a new transfer.

- Before a manifest is adopted, DATA packets of up to `maxSessions` sessions are buffered side by side. The first manifest that is adopted selects the session; all other buffers are dropped.
- After adoption, every packet with a different session id, manifest or data, is `foreign` and ignored. The receiver records up to 64 distinct foreign session ids and reports their number, so that a user interface can say that another transfer is visible.
- A receiver can be pinned to one session id in advance; all other session ids are then `foreign` from the start and are not buffered.
- A sender that restarts with new settings produces a new session id; a receiver still locked to the old session reports the new one as foreign.

### 3.4 Session id reuse

If a manifest arrives with the active session id but different bytes, it is `rejected` with reason `conflict` and the originally adopted manifest remains authoritative. DATA packets with the active session id are always interpreted under the adopted manifest; if they were produced under different parameters they are rejected (`bad-length`, `bad-block`, `bad-esi`) or, if they happen to pass those checks, corrupt the decode and cause finalisation to fail. Session ids are 32 random bits, so accidental reuse between concurrent transfers is improbable; deliberate reuse is a denial-of-service vector (SPECIFICATION.md section 14).

### 3.5 Empty file

An empty, unencrypted original file gives `transferLength` 0 and no blocks. The receiver goes from adoption directly to `assembled`; finalisation verifies SHA-256 of the empty string. An empty encrypted file has `transferLength` 16 (the tag alone) and one block of one symbol.

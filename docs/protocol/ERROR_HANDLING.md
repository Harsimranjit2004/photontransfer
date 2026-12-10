# POTP version 1 error handling

This document lists every error the reference implementation can report while parsing packets and running a receiver, and states what a receiver does for each class of malformed or hostile input. Layouts are in [PACKET_FORMAT.md](PACKET_FORMAT.md), states in [SESSION_LIFECYCLE.md](SESSION_LIFECYCLE.md).

General rules:

- Every input is treated as hostile. A received packet can never crash a receiver or raise an exception out of the packet-processing entry point; it produces a status.
- An invalid packet is dropped individually. It does not end the session, change the receiver state or affect packets already accepted. The only terminal failures are the integrity failures summarised in section 4.
- There is no reverse channel, so no error is ever signalled to the sender.

## 1. Parser error codes (`PacketError`)

The parser raises one of seven codes. The receiver converts each into the status `rejected` with the code as the reason.

| Code                  | Raised when                                                                                                                                                                                                                                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `too-short`           | The packet is shorter than 10 bytes. A DATA packet is shorter than 17 bytes (no payload). A MANIFEST has fewer than 21 bytes before the CRC, or has the ENCRYPTED flag and fewer than 42 bytes before the CRC.                                       |
| `bad-magic`           | Byte 0 is not `0x50`.                                                                                                                                                                                                                                |
| `unsupported-version` | The version nibble (high nibble of byte 1) is not 1.                                                                                                                                                                                                 |
| `bad-crc`             | The trailing CRC-32C does not match the preceding bytes.                                                                                                                                                                                             |
| `unknown-type`        | The CRC is valid but the type nibble is neither 0 (MANIFEST) nor 1 (DATA).                                                                                                                                                                           |
| `limit`               | A DATA packet is longer than 4112 bytes (payload above 4096). A MANIFEST packet is longer than 4112 bytes. When encoding: a file name above 120 bytes, a MIME type above 60 bytes, or an extension with a type above 255 or a value above 255 bytes. |
| `malformed`           | Any other structural or range violation: see the list below.                                                                                                                                                                                         |

`malformed` is raised for:

- MANIFEST: unknown transport id; metadata length running past the CRC; truncated extension record; extension value running past the CRC; any extension with the critical bit (`0x80`) set; flag bits outside `0x07`; compression id other than 0 or 1; COMPRESSED flag not matching the compression id; `symbolSize` outside 1 to 4096; `maxBlockSymbols` outside 1 to 8192; `transferLength` above 2^40; more than 65535 blocks; kdf id other than 1; iteration count outside 100,000 to 10,000,000; ENCRYPTED with `transferLength` below 16; metadata length outside 40 to 220 (not encrypted) or 56 to 236 (encrypted).
- File metadata structure: shorter than 40 bytes; name length above 120 or running past the end; MIME length above 60; total length not exactly `40 + nameLen + mimeLen`; name or MIME type not well-formed UTF-8.
- When encoding only: ENCRYPTED flag without KDF parameters or the reverse; salt not 16 bytes; digest not 32 bytes.

Note that out-of-range numeric fields in a received manifest are reported as `malformed`, not as `limit`; on receipt, `limit` is raised only for the total packet length.

The checks are applied in a fixed order (PACKET_FORMAT.md sections 1.1 and 3.4). In particular `bad-magic` and `unsupported-version` are decided before the CRC is examined, and `unknown-type` only after the CRC has verified.

## 2. Receiver push statuses

Each packet handed to the receiver yields exactly one status.

| Status            | Meaning                                                                                                               | Effect                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `manifest`        | First acceptable manifest; it is now the active session.                                                              | State becomes `receiving` (or `assembled` if there are no blocks); buffered packets of the session are replayed. |
| `manifest-repeat` | Byte-identical copy of the adopted manifest.                                                                          | None.                                                                                                            |
| `useful`          | DATA packet that advanced decoding of its block.                                                                      | May complete the block and the transfer.                                                                         |
| `redundant`       | Valid DATA packet that adds nothing: linearly dependent, block already decoded, or receiver already past `receiving`. | None.                                                                                                            |
| `duplicate`       | DATA packet whose (block, ESI) was already processed.                                                                 | None.                                                                                                            |
| `buffered`        | DATA packet stored because no manifest has been adopted yet.                                                          | State becomes `buffering` if it was `idle`.                                                                      |
| `foreign`         | Packet of a session other than the active or pinned one, or DATA of a session beyond the pre-manifest session limit.  | Session id recorded for statistics (up to 64); otherwise none.                                                   |
| `rejected`        | Packet refused. A reason is attached.                                                                                 | Counted per reason; otherwise none.                                                                              |

Reasons attached to `rejected`:

| Reason                                                                                           | Source   | When                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `too-short`, `bad-magic`, `unsupported-version`, `bad-crc`, `unknown-type`, `limit`, `malformed` | parser   | Section 1. `malformed` is also used at adoption when the clear metadata of a manifest cannot be decoded, or when, for an uncompressed session, its `originalLength` differs from `transferLength`.                             |
| `conflict`                                                                                       | receiver | A manifest carries the active session id but its bytes differ from the adopted manifest.                                                                                                                                       |
| `bad-length`                                                                                     | receiver | DATA payload length differs from the session's `symbolSize`.                                                                                                                                                                   |
| `bad-block`                                                                                      | receiver | DATA block number is not below the block count.                                                                                                                                                                                |
| `bad-esi`                                                                                        | receiver | Sequential transport and `ESI >= K[block]`.                                                                                                                                                                                    |
| `over-limit`                                                                                     | receiver | Manifest refused at adoption because a size limit is exceeded: `transferLength` above `maxTransferBytes`; `originalLength` above `maxFileBytes` (clear metadata); or estimated decoder working memory above `maxDecoderBytes`. |
| `overflow`                                                                                       | receiver | Pre-manifest buffer of the packet's session is full (`maxPendingPackets` or `maxPendingBytes`).                                                                                                                                |

`over-limit` is used only for size limits. An inconsistency between the declared file size and the transfer length is `malformed`.

## 3. Handling by input class

### 3.1 Lengths

| Input                                                                                                               | Result       |
| ------------------------------------------------------------------------------------------------------------------- | ------------ |
| Empty input, or fewer than 10 bytes                                                                                 | `too-short`  |
| DATA with zero payload bytes (16 bytes total)                                                                       | `too-short`  |
| DATA with payload above 4096 bytes                                                                                  | `limit`      |
| DATA with a payload length other than `symbolSize` (after a manifest is adopted, or at replay of a buffered packet) | `bad-length` |
| MANIFEST cut before the fixed fields or the KDF block are complete                                                  | `too-short`  |
| MANIFEST longer than 4112 bytes                                                                                     | `limit`      |
| MANIFEST whose `metaLen` or an extension length points past the CRC                                                 | `malformed`  |
| Metadata whose internal lengths do not add up exactly                                                               | `malformed`  |

All length fields are compared with the bytes actually present before the bytes they describe are read.

### 3.2 Unknown version

Any packet whose version nibble is not 1 is `rejected` with `unsupported-version`. The receiver does not attempt to interpret any other field of it, including the session id, does not treat it as a foreign session, and keeps processing version 1 packets normally. An application MAY use the count of `unsupported-version` rejections to tell the user that the sender uses a newer protocol.

### 3.3 Unknown packet type

A version 1 packet with a valid CRC and a type nibble of 2 to 15 is `rejected` with `unknown-type`. The session is unaffected.

### 3.4 Unknown critical extension

A manifest containing any extension whose type has bit `0x80` set is `rejected` with `malformed`. The manifest is not adopted, so the session cannot start on this receiver; its DATA packets stay in the pre-manifest buffer until the buffer limits are reached and are then rejected with `overflow`. Extensions without the critical bit are ignored.

### 3.5 Unknown flag, transport, compression or KDF

A manifest with a flag bit outside `0x07`, a transport id above 2, a compression id above 1 or a kdf id other than 1 is `rejected` with `malformed`. There is no fallback or partial acceptance.

### 3.6 Bad block number or ESI

- `block >= Z`: `bad-block`.
- Sequential transport, `ESI >= K[block]`: `bad-esi`.
- RLF and LT: every 32-bit ESI is valid. `ESI < K[block]` is a source symbol, anything else a repair symbol whose neighbours are computed from the ESI. No ESI value causes an allocation or an out-of-range access.

### 3.7 Payload size mismatch

A DATA packet of the active session whose payload is not exactly `symbolSize` bytes is `rejected` with `bad-length`, including a packet for the last, padded symbol: padding is always transmitted.

### 3.8 Manifest that contradicts an earlier one

Once a manifest is adopted, any manifest with the same session id that is not byte-for-byte identical (different field, different metadata, different or reordered extensions, a single differing bit that still passes the CRC) is `rejected` with `conflict`. The adopted manifest is never replaced or merged. A manifest with a different session id is `foreign`.

Before any manifest is adopted there is nothing to contradict: a manifest that was itself rejected (for example `over-limit`) leaves no trace, and the next acceptable manifest is adopted.

### 3.9 Oversize transfer

A manifest is refused with `over-limit`, before anything is allocated for it, if any of the following holds:

- `transferLength` exceeds `maxTransferBytes`;
- the declared `originalLength` exceeds `maxFileBytes` (clear metadata);
- the working memory the block decoders would need exceeds `maxDecoderBytes`. The estimate is `sum over blocks of K * (ceil(T/4)*4 + ceil(K/32)*4 + 8)` bytes, computed from `transferLength`, `symbolSize` and `maxBlockSymbols` alone (SPECIFICATION.md section 12). This stops a manifest that describes many maximum-size blocks of very small symbols, whose elimination matrices would be far larger than the transfer itself.

A clear manifest of an uncompressed session whose `originalLength` differs from `transferLength` is refused with `malformed`.

For an encrypted session `originalLength` is unknown until the password is supplied; if it then exceeds `maxFileBytes`, or is inconsistent with `transferLength` (minus 16) for an uncompressed session, the unlock operation fails with an integrity error and the receiver enters `failed`.

Values beyond the protocol maxima (`transferLength` above 2^40, more than 65535 blocks) never reach this stage; the parser reports them as `malformed`.

### 3.10 Pre-manifest flooding

DATA packets received before a manifest are buffered only within the limits `maxSessions`, `maxPendingPackets` and `maxPendingBytes`. Beyond `maxSessions` sessions a packet is `foreign` and not stored; beyond the per-session bounds it is `rejected` with `overflow` and not stored. Memory held before a manifest is therefore bounded by `maxSessions * maxPendingBytes`.

### 3.11 Decompression overrun

The inflater writes into a buffer of exactly `originalLength` bytes, a value already checked against `maxFileBytes`. Output is checked as it is produced:

| Condition                                               | Result                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The stream produces more than `originalLength` bytes    | integrity error "decompressed data exceeds the declared file size"; inflation stops at the ceiling |
| The stream ends after fewer than `originalLength` bytes | integrity error "decompressed data is shorter than the declared file size"                         |
| The stream is corrupt or truncated                      | integrity error "corrupt compressed stream"                                                        |

Each of these moves the receiver to `failed`.

### 3.12 Wrong password

The password is tested against the GCM tag of the encrypted metadata. A failed authentication makes the unlock operation report "wrong password" (a false result, not an error). The state is unchanged and further attempts are allowed. Each attempt costs one PBKDF2 derivation with the iteration count from the manifest, which is bounded by the 10,000,000 maximum the parser enforces.

A wrong password cannot be distinguished from a manifest whose authenticated header fields, salt or metadata ciphertext were modified in a way that still passed the CRC.

If the metadata authenticates but the plaintext is not a decodable metadata structure, the password was right and the sender produced metadata this receiver cannot read. The unlock operation then fails with the integrity error "unreadable file metadata" and the receiver enters `failed`; it does not report a wrong password.

Requesting an unlock when no manifest has been adopted, or for a session that is not encrypted, is a usage error of the caller, as is finalising before the state is `assembled` or before an encrypted session is unlocked. Usage errors do not change the receiver state.

### 3.13 Payload authentication failure

If the metadata authenticated (so the password is right) but the GCM tag of the reassembled payload does not verify, some accepted symbol was wrong. Finalisation fails with the integrity error "decryption failed: the received data is corrupt or was tampered with" and the receiver enters `failed`. No plaintext is released.

### 3.14 Hash mismatch

If SHA-256 of the reconstructed file differs from the digest in the metadata, finalisation fails with the integrity error "SHA-256 mismatch: the reconstructed file is corrupt", the reconstructed bytes are discarded and the receiver enters `failed`. For an uncompressed, unencrypted session a reassembled length different from `originalLength` is reported the same way ("reconstructed size does not match the declared file size").

A receiver MUST NOT present the file as received, offer it for saving or write it to its final location before this comparison has succeeded.

Causes are a corrupted packet that passed the CRC by chance, an injected packet, a sender defect or a decoder defect. The receiver cannot tell which symbol was wrong and the session is not recoverable; the user has to start a new reception.

## 4. Summary of terminal failures

| Failure                                                                                                                                 | Detected in  | State afterwards |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------- |
| Metadata of an encrypted session authenticates but cannot be decoded, violates a size limit or is inconsistent with the transfer length | unlock       | `failed`         |
| Payload GCM tag does not verify                                                                                                         | finalisation | `failed`         |
| DEFLATE stream corrupt, too long or too short                                                                                           | finalisation | `failed`         |
| Reassembled length differs from `originalLength` (uncompressed)                                                                         | finalisation | `failed`         |
| SHA-256 mismatch                                                                                                                        | finalisation | `failed`         |

Everything else is a per-packet rejection.

## 5. Nothing is allocated from unvalidated fields

A conforming receiver MUST NOT size an allocation, a loop bound or an index from a received value before that value has passed its checks. The reference implementation observes the following order:

| Allocation or computation                                                        | Driven by                                         | Validated first by                                                                                                                                                                                   |
| -------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reading any header field                                                         | packet length                                     | length check, then magic, version and CRC                                                                                                                                                            |
| Copy of metadata bytes, copies of extension values                               | `metaLen`, extension length                       | comparison with the remaining packet bytes; the packet itself is at most 4112 bytes                                                                                                                  |
| Pre-manifest buffer                                                              | number and size of DATA packets                   | `maxSessions`, `maxPendingPackets`, `maxPendingBytes`; each packet at most 4112 bytes                                                                                                                |
| Block plan (two arrays of one entry per block)                                   | `transferLength`, `symbolSize`, `maxBlockSymbols` | parser ranges (at most 65535 blocks) and `maxTransferBytes`                                                                                                                                          |
| Block decoder (symbol store of `K` symbols, coefficient matrix, seen-ESI bitmap) | `K[block]`, `symbolSize`                          | parser ranges and `maxDecoderBytes`, which bounds the total over all blocks at adoption; each decoder is created only when a packet with a valid block number and the correct payload length arrives |
| Seen-ESI set for repair symbols                                                  | number of distinct repair ESIs                    | fixed cap of `4*K + 1024` entries per block                                                                                                                                                          |
| Unresolved-symbol store of the peeling decoder                                   | number of pending LT symbols                      | fixed cap of `3*K + 64` entries per block                                                                                                                                                            |
| LT neighbour list                                                                | degree                                            | at most `K`, itself at most 8192                                                                                                                                                                     |
| Reassembly buffer                                                                | `transferLength`                                  | `maxTransferBytes`                                                                                                                                                                                   |
| Key derivation work                                                              | iteration count                                   | 100,000 to 10,000,000                                                                                                                                                                                |
| Decompression buffer                                                             | `originalLength`                                  | `maxFileBytes`, checked at adoption (clear metadata) or at unlock (encrypted metadata, after authentication)                                                                                         |
| Foreign session id set                                                           | number of foreign sessions                        | fixed cap of 64 entries                                                                                                                                                                              |

File names and MIME types are never used to derive a path or a content type without sanitising (SPECIFICATION.md section 14).

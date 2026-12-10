# POTP version 1 compatibility and versioning

This document states how version 1 implementations treat values they do not know, which changes are possible without a new protocol version, which values are assigned, and how to build and check an independent implementation. It describes the actual behaviour of the reference implementation; see [SPECIFICATION.md](SPECIFICATION.md) and [PACKET_FORMAT.md](PACKET_FORMAT.md) for the definitions.

## 1. Version nibble

Byte 1 of every packet carries the protocol version in its high nibble and the packet type in its low nibble. This document describes version 1 (byte 1 is `0x10` for MANIFEST, `0x11` for DATA).

- The version is per packet. There is no negotiation and no version field elsewhere.
- A version 1 receiver accepts only version 1. A packet with any other version nibble (0, or 2 to 15) is rejected with `unsupported-version` before its CRC or any other field is examined. Nothing else about the packet is assumed, not even that the CRC trailer or the session id are where version 1 puts them.
- The only properties a future version can rely on a version 1 receiver to observe are therefore: byte 0 is the magic `0x50`, and the high nibble of byte 1 is the version. A packet that does not start with `0x50` is rejected with `bad-magic`.
- A version 1 receiver that sees packets of another version keeps running and continues to process version 1 packets. It does not downgrade, and it does not treat the other-version packets as a foreign session.
- A sender MUST use the same version in every packet of a session.
- There are 16 version values. Version 0 is not assigned.

## 2. Treatment of unknown values by a version 1 receiver

| Item                                                 | Unknown value                 | Behaviour                                                       | Consequence                                                   |
| ---------------------------------------------------- | ----------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------- |
| Magic byte                                           | not `0x50`                    | packet rejected, `bad-magic`                                    | not a POTP frame                                              |
| Version nibble                                       | not 1                         | packet rejected, `unsupported-version`                          | whole session invisible to this receiver                      |
| Packet type nibble                                   | 2 to 15                       | packet rejected, `unknown-type` (after the CRC verified)        | that packet is dropped; the rest of the session is unaffected |
| Flag bits                                            | any of `0xf8` set             | manifest rejected, `malformed`                                  | session cannot start                                          |
| Flag `0x04` (BUNDLE)                                 | known                         | accepted; the core receiver does not act on it                  | none                                                          |
| Transport id                                         | 3 to 255                      | manifest rejected, `malformed`                                  | session cannot start                                          |
| Compression id                                       | 2 to 255                      | manifest rejected, `malformed`                                  | session cannot start                                          |
| KDF id                                               | not 1                         | manifest rejected, `malformed`                                  | session cannot start                                          |
| Extension, critical bit set (`0x80` to `0xff`)       | every value (none is defined) | manifest rejected, `malformed`                                  | session cannot start                                          |
| Extension, critical bit clear (`0x00` to `0x7f`)     | every value (none is defined) | record skipped, manifest accepted                               | none                                                          |
| ESI above anything the sender schedule would produce | any u32                       | accepted for RLF and LT; `bad-esi` for sequential if `ESI >= K` | none                                                          |

"Session cannot start" means the manifest is never adopted. DATA packets of the session are buffered up to the pre-manifest limits and then rejected with `overflow`; the receiver stays in `idle` or `buffering` and remains able to adopt a different session.

There is no mechanism for ignoring an unknown flag: all five unassigned flag bits behave as "critical". The only forward-compatible, ignorable signalling channel in a version 1 manifest is a non-critical extension.

A version 1 sender MUST set unassigned flag bits to zero and MUST NOT emit packet types, transport ids, compression ids, KDF ids or critical extensions that are not assigned in section 4.

## 3. What may change without a version bump

The following are not part of the wire contract. A sender or receiver may change them freely and remain interoperable with every version 1 implementation:

- Sender schedule: the manifest interval, the order of source and repair symbols, which repair ESIs are used, how often anything is repeated, frame rate, pausing and seeking (subject to the constraints in SPECIFICATION.md section 8).
- Sender parameter choices within the valid ranges: `symbolSize`, `maxBlockSymbols`, transport, PBKDF2 iteration count.
- Compression policy: whether to compress and with what DEFLATE effort. Any valid raw DEFLATE stream is acceptable.
- Optical parameters: QR version, error correction level, binary or base45 framing, module size, colours, quiet zone. They are discovered from each frame; a sender may even vary them between frames.
- File name and MIME type sanitising on either side.
- Receiver decoding algorithm (Gaussian elimination, peeling, or anything else that solves the system).
- Receiver resource limits, including the decoder memory bound, and the size of the pre-manifest buffer.
- Receiver status names, statistics and messages. The error codes in ERROR_HANDLING.md are an API of the reference implementation and a test oracle, not something exchanged on the wire.

The following can be added compatibly, in the sense that existing version 1 receivers keep working:

- New non-critical extension types. Old receivers ignore them. Note that an old receiver compares manifests byte for byte, so a sender MUST still send identical manifest bytes throughout a session.
- New packet types under version 1. Old receivers drop such packets individually (`unknown-type`) and complete the transfer from MANIFEST and DATA packets, provided the session remains decodable without the new packets.

The following cannot be changed or added without old receivers refusing the session, and therefore require either a new protocol version or acceptance that version 1 receivers will reject the manifest:

- Any change to the common header, the DATA layout, the fixed manifest fields or the metadata structure.
- New flag bits, transport ids, compression ids or KDF ids.
- Critical extensions.
- Any change to `fmix32`, `symbolSeed`, `streamWord`, the RLF coefficient rule, the LT degree distribution or neighbour selection, the block partitioning, the padding rule, the key derivation (including NFKC normalisation), the nonces, the associated data, or the CRC parameters. Such a change under the same transport id would not be detected by old receivers at all: they would accept the packets, decode wrong data and fail at the final integrity check.

## 4. Registries of assigned values

### 4.1 Magic and version

| Field   | Value      | Meaning            |
| ------- | ---------- | ------------------ |
| Magic   | `0x50`     | POTP packet        |
| Version | 1          | this specification |
| Version | 0, 2 to 15 | unassigned         |

### 4.2 Packet types

| Value   | Name       |
| ------- | ---------- |
| 0       | MANIFEST   |
| 1       | DATA       |
| 2 to 15 | unassigned |

### 4.3 Manifest flags

| Bit                                    | Name       | Notes                              |
| -------------------------------------- | ---------- | ---------------------------------- |
| `0x01`                                 | COMPRESSED | must agree with the compression id |
| `0x02`                                 | ENCRYPTED  | KDF block present                  |
| `0x04`                                 | BUNDLE     | informational                      |
| `0x08`, `0x10`, `0x20`, `0x40`, `0x80` | unassigned | must be zero                       |

### 4.4 Transport ids

| Value    | Name       | Repair symbols                                     |
| -------- | ---------- | -------------------------------------------------- |
| 0        | `seq`      | none                                               |
| 1        | `rlf`      | dense random linear combination over GF(2)         |
| 2        | `lt`       | LT code, robust-soliton-shaped degree distribution |
| 3 to 255 | unassigned |                                                    |

### 4.5 Compression ids

| Value    | Name                         |
| -------- | ---------------------------- |
| 0        | none                         |
| 1        | DEFLATE, raw RFC 1951 stream |
| 2 to 255 | unassigned                   |

### 4.6 KDF ids

| Value       | Name               | Parameters                                                                |
| ----------- | ------------------ | ------------------------------------------------------------------------- |
| 1           | PBKDF2-HMAC-SHA256 | u32 iteration count (100,000 to 10,000,000), 16-byte salt, 32-byte output |
| 0, 2 to 255 | unassigned         |                                                                           |

The cipher is not negotiated: an encrypted version 1 session always uses AES-256-GCM with the fixed nonces of SPECIFICATION.md section 9.2.

### 4.7 Extension types

| Value            | Name                     |
| ---------------- | ------------------------ |
| `0x00` to `0x7f` | unassigned, non-critical |
| `0x80` to `0xff` | unassigned, critical     |

### 4.8 Optical framing marker

| First byte of QR content | Meaning                                                       |
| ------------------------ | ------------------------------------------------------------- |
| `0x50`                   | binary framing: the content is the packet                     |
| `0x3a` (`:`)             | base45 framing: the rest is the Base45 encoding of the packet |

### 4.9 Fixed constants

| Constant                        | Value                      |
| ------------------------------- | -------------------------- |
| Common header length            | 6                          |
| DATA header length              | 12                         |
| CRC length                      | 4                          |
| DATA overhead                   | 16                         |
| Maximum symbol size             | 4096                       |
| Maximum symbols per block       | 8192                       |
| Maximum blocks                  | 65535                      |
| Maximum DATA packet length      | 4112                       |
| Maximum MANIFEST packet length  | 4112                       |
| Maximum transfer length         | 2^40                       |
| Maximum file name length        | 120 bytes                  |
| Maximum MIME type length        | 60 bytes                   |
| Salt length                     | 16                         |
| GCM tag length                  | 16                         |
| GCM nonce, metadata             | `000000000000000000000001` |
| GCM nonce, payload              | `000000000000000000000002` |
| Seed constant in `symbolSeed`   | `0x50544f50`               |
| Stream constant in `streamWord` | `0x9e3779b9`               |

## 5. Golden vectors

`test-vectors/vectors.json` is the conformance reference. It is produced by `scripts/gen-test-vectors.ts`:

```
npm run vectors
```

The command rewrites the file from the reference implementation. The output is deterministic: the session id, the salt and the input file are fixed. The unit test `tests/unit/vectors.test.ts` fails if the stored file differs from what the current code generates, so the file in the repository always matches the implementation.

Contents:

| Key                                              | Content                                                                                                                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`                                          | The 300-byte test file as hex and the session parameters (session id `0badc0de`, symbol size 64, maximum block symbols 4, manifest interval 4).                           |
| `primitives.crc32c_123456789`                    | CRC-32C check value.                                                                                                                                                      |
| `primitives.fmix32`                              | Pairs of input and output.                                                                                                                                                |
| `primitives.symbolSeed_session_block1_esi7`      | `symbolSeed(0x0badc0de, 1, 7)`.                                                                                                                                           |
| `primitives.streamWords_seed42`                  | `streamWord(42, 0)`, `streamWord(42, 1)`, `streamWord(42, 2)`.                                                                                                            |
| `primitives.rlfCoefficients_block0_esi4_K4`      | Coefficient words for a block of 4 symbols. This is a standalone primitive value; it does not correspond to a block of the transfer vectors, whose block 0 has 3 symbols. |
| `primitives.rlfCoefficients_block0_esi100_K70`   | Coefficient words for `K = 70` (three words, the last one masked to 6 bits).                                                                                              |
| `primitives.ltDegreeCdf_K8`                      | The eight doubles of the LT cumulative distribution for `K = 8`.                                                                                                          |
| `primitives.ltNeighbors_block0_esi8to15_K8`      | Neighbour lists, in selection order, for ESIs 8 to 15.                                                                                                                    |
| `primitives.base45`                              | Pairs of ASCII input and Base45 output.                                                                                                                                   |
| `primitives.qrCapacity`                          | QR byte and alphanumeric capacities and the resulting maximum packet sizes for both framings.                                                                             |
| `transfers.seq`, `transfers.rlf`, `transfers.lt` | For each transport: the manifest, the block sizes, two source packets, three repair packets (not for `seq`) and the first 12 entries of the frame schedule.               |
| `encrypted`                                      | Password, iteration count, salt, manifest, first DATA packet and transfer length of an encrypted RLF session.                                                             |
| `compressed`                                     | Manifest, first DATA packet and transfer length of a session with forced DEFLATE.                                                                                         |
| `invalid`                                        | Inputs that must be rejected, each with the expected error code.                                                                                                          |

Numbers in the JSON file are decimal. JSON numbers such as the entries of `ltDegreeCdf_K8` are the shortest decimal strings that round-trip to the intended doubles; parse them as doubles and compare for exact equality.

## 6. Implementing a compatible receiver

Work through the steps in order; each can be checked against the vectors before moving on.

1. CRC-32C. Check `primitives.crc32c_123456789` (`e3069283`).
2. Packet parser with the validation order of PACKET_FORMAT.md section 1.1. Parse every packet under `transfers`, `encrypted` and `compressed`; compare the fields with the annotated examples in PACKET_FORMAT.md section 6. Feed every entry of `invalid` and compare the error class with `expect`.
3. Manifest field validation (PACKET_FORMAT.md section 3.4), including rejection of unknown flags, transports, compression ids, KDF ids and critical extensions, and acceptance of non-critical extensions.
4. Metadata structure decoding with exact-length and strict UTF-8 checks.
5. Block partitioning. For `transferLength` 300, symbol size 64 and maximum block symbols 4, the plan must equal `blockK` in the vectors (`[3, 2]`).
6. `fmix32`, `symbolSeed`, `streamWord`. Check the three `primitives` entries. Use unsigned 32-bit wrapping arithmetic; in languages without it, mask after every multiplication and addition.
7. RLF coefficients. Check both `rlfCoefficients` vectors, which cover the last-word mask. Then recompute `transfers.rlf.repair_b0_K`, `repair_b0_K1` and `repair_b1_1000` from `input.fileHex` and compare whole packets.
8. LT degree table in double precision. Check `ltDegreeCdf_K8` for exact equality, then `ltNeighbors_block0_esi8to15_K8`, then recompute the three `transfers.lt` repair packets.
9. Block decoders. A Gaussian elimination over GF(2) on (coefficient vector, symbol) rows serves both RLF and LT; the sequential transport needs only a table. Test with block 0 of `transfers.rlf`: `source_b0_e0` (symbol 0), `repair_b0_K` (symbols 0 and 1) and `repair_b0_K1` (symbol 1) have rank 2, not 3. Feeding them in that order must classify the first two as useful and the third as linearly dependent, and must yield source symbols 0 and 1, which equal bytes 0 to 127 of the input file. Source symbol 2 (bytes 128 to 191 of the input file) completes the block.
10. Session handling as in SESSION_LIFECYCLE.md: first manifest wins, byte-exact manifest comparison, pre-manifest buffering with limits, foreign sessions, per-packet validation against the manifest, duplicate detection.
11. Reassembly: concatenate the source symbols in block order and truncate to `transferLength`.
12. Decryption. Derive the key from `encrypted.password` (NFKC, UTF-8), `encrypted.saltHex` and `encrypted.kdfIterations`. Decrypt the metadata field of `encrypted.manifest` with nonce 1 and the first 40 bytes of the manifest as associated data; the plaintext must equal the 74-byte metadata of `transfers.rlf.manifest`. Check that a different password fails authentication. Check the payload path by encrypting `input.fileHex` with nonce 2 and the same associated data: the result must be 316 bytes and its first 64 bytes must equal the payload of `encrypted.source_b0_e0`.
13. Decompression with a hard ceiling. Inflate the first 12 payload bytes of `compressed.source_b0_e0` as a raw DEFLATE stream; the result must be `abcabcabc` repeated 100 times (900 bytes). Verify that output longer or shorter than `originalLength` is refused.
14. Final SHA-256 check against the digest in the metadata. Do not release data before it passes.
15. Limits. Enforce the receiver limits of SPECIFICATION.md section 12 before allocating, including a bound on decoder working memory computed from the manifest before it is adopted, and review the table in ERROR_HANDLING.md section 5.
16. Optical layer. Read QR content as raw bytes; apply the `:` rule of SPECIFICATION.md section 13; check the Base45 decoder against `primitives.base45` and make it reject non-canonical input.
17. End-to-end check against the reference sender: generate frames with the reference implementation for each transport, drop a random subset, and confirm that the file is recovered and verified.

## 7. Implementing a compatible sender

1. Steps 1, 5, 6, 7 and 8 of section 6 (CRC, partitioning, pseudo-random functions, RLF and LT symbol definitions).
2. SHA-256 of the original file, before any transformation.
3. Optional compression to a raw DEFLATE stream; set flag `0x01` and compression id 1 together, or neither. Do not append anything after the stream.
4. Session id from a cryptographically secure random source.
5. Optional encryption: fresh random 16-byte salt for every session, iteration count between 100,000 and 10,000,000, NFKC-normalised password, metadata under nonce 1, payload under nonce 2, associated data equal to the first 40 manifest bytes. Add 16 to `transferLength`.
6. Metadata structure: name at most 120 bytes and MIME type at most 60 bytes of well-formed UTF-8. For an uncompressed session `originalLength` must equal `transferLength` (minus 16 if encrypted), or receivers refuse the manifest.
7. Manifest serialisation. With the inputs of the vectors, the output must equal `transfers.<transport>.manifest`, `encrypted.manifest` and `compressed.manifest` byte for byte. The compressed manifest depends on the exact DEFLATE output (`transferLength` 12 and the digest are fixed, but another compressor may produce a different valid stream and therefore a different `transferLength`); in that case compare all other fields.
8. Respect the ranges: symbol size 1 to 4096, maximum block symbols 1 to 8192, at most 65535 blocks, transfer length at most 2^40. Keep the manifest at or below 4112 bytes. Stay within the default receiver limits (64 MiB transfer payload, 256 MiB original file, 256 MiB estimated decoder memory as defined in SPECIFICATION.md section 12) unless the receivers are known to be configured otherwise; the decoder memory limit rules out combining very small symbols with large blocks on large transfers.
9. DATA packets: always exactly `symbolSize` payload bytes, zero padding in the last symbol. With the inputs of the vectors, `source_b0_e0`, `source_b1_last` and the repair packets must match byte for byte.
10. Schedule: send the identical manifest bytes repeatedly; send every source symbol; for RLF and LT continue with repair symbols using ESIs from `K[b]` upwards; for the sequential transport repeat the source symbols. The reference schedule is in SPECIFICATION.md section 8 and its first 12 frames are in `schedule_first_12`; matching it is optional.
11. Never change any manifest byte during a session. Start a new session id (and a new salt) for every new transfer.
12. Optical layer: one packet per QR symbol, binary framing in byte mode or `:` plus Base45 in alphanumeric mode. Choose `symbolSize` so that a DATA packet (`symbolSize + 16` bytes) and the manifest both fit the chosen QR version and error correction level; `primitives.qrCapacity` lists reference capacities.
13. End-to-end check against the reference receiver with frame loss, for each transport, with and without compression and encryption.

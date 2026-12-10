# POTP version 1 packet format

This document gives the byte-level layout of every POTP v1 structure and annotates real packets from `test-vectors/vectors.json`. Semantics are in [SPECIFICATION.md](SPECIFICATION.md).

All integers are unsigned and big-endian. Offsets are zero-based byte offsets from the start of the packet. `uN` means an N-bit unsigned integer.

## 1. Common header

Every packet starts with the same 6 bytes and ends with a 4-byte CRC.

```
 offset  0        1        2                                   6
        +--------+--------+--------+--------+--------+--------+-- ... --+--------+--------+--------+--------+
        | magic  |ver|type|            session id             |  body   |              CRC-32C              |
        +--------+--------+--------+--------+--------+--------+-- ... --+--------+--------+--------+--------+
                                                                         len-4                          len-1
```

| Offset | Size     | Field            | Value                                                      |
| ------ | -------- | ---------------- | ---------------------------------------------------------- |
| 0      | 1        | magic            | `0x50` (ASCII `P`)                                         |
| 1      | 1        | version and type | high nibble: protocol version (1); low nibble: packet type |
| 2      | 4        | session id       | u32, any value                                             |
| 6      | variable | body             | depends on the packet type                                 |
| len-4  | 4        | CRC-32C          | u32, CRC-32C of bytes `0 .. len-5`                         |

Packet types:

| Type nibble | Byte 1 for version 1 | Packet                   |
| ----------- | -------------------- | ------------------------ |
| 0           | `0x10`               | MANIFEST                 |
| 1           | `0x11`               | DATA                     |
| 2 to 15     | `0x12` to `0x1f`     | not defined in version 1 |

CRC-32C parameters: reflected polynomial `0x82F63B78`, initial value `0xFFFFFFFF`, final XOR `0xFFFFFFFF`. The CRC of the nine ASCII bytes `123456789` is `0xE3069283`; the CRC of the empty string is 0.

### 1.1 Validation order

A parser MUST apply the following checks in this order and stop at the first failure. The order determines which error code is reported (see [ERROR_HANDLING.md](ERROR_HANDLING.md)).

1. Length below 10 bytes (6-byte header plus CRC): `too-short`.
2. Byte 0 is not `0x50`: `bad-magic`.
3. High nibble of byte 1 is not 1: `unsupported-version`.
4. CRC mismatch: `bad-crc`.
5. Type-specific checks (sections 2 and 3). A type nibble other than 0 or 1: `unknown-type`.

Magic and version are checked before the CRC. A packet of another protocol version is therefore reported as `unsupported-version` whether or not its trailer would verify under the version 1 rules.

## 2. DATA packet

```
 offset  0      1      2             6          8              12                  12+T        16+T
        +------+------+-------------+----------+---------------+--- ... ----------+-------------+
        | 0x50 | 0x11 | session id  |  block   |      ESI      |     payload      |   CRC-32C   |
        +------+------+-------------+----------+---------------+--- ... ----------+-------------+
          1      1         4             2             4          T bytes               4
```

| Offset | Size | Field            | Range                                                                          |
| ------ | ---- | ---------------- | ------------------------------------------------------------------------------ |
| 0      | 1    | magic            | `0x50`                                                                         |
| 1      | 1    | version and type | `0x11`                                                                         |
| 2      | 4    | session id       | u32                                                                            |
| 6      | 2    | block            | u16, source block number, 0 to 65534 in a valid session (at most 65535 blocks) |
| 8      | 4    | ESI              | u32, encoding symbol identifier                                                |
| 12     | T    | payload          | one encoding symbol                                                            |
| 12+T   | 4    | CRC-32C          | over bytes `0 .. 11+T`                                                         |

- The overhead is 16 bytes (12-byte header, 4-byte CRC).
- The payload length is not stored. It is the packet length minus 16.
- Parser checks after the CRC: a total length below 17 (no payload) is `too-short`; a total length above 4112 (payload above 4096 bytes) is `limit`.
- Minimum packet size 17 bytes, maximum 4112 bytes.
- Whether the payload length equals the session's `symbolSize`, and whether `block` and `ESI` are in range, can only be checked against a manifest. Those checks are made by the receiver, not the parser (ERROR_HANDLING.md section 3).

## 3. MANIFEST packet

### 3.1 Without encryption (flag `0x02` clear)

```
 offset  0      1      2            6       7           8             9            11
        +------+------+------------+-------+-----------+-------------+------------+
        | 0x50 | 0x10 | session id | flags | transport | compression | symbolSize |
        +------+------+------------+-------+-----------+-------------+------------+
          1      1        4           1        1            1             2

         11                13                19        21              21+N           end-4     end
        +-----------------+-----------------+---------+---- ... ------+---- ... -----+----------+
        | maxBlockSymbols | transferLength  | metaLen |   metadata    |  extensions  | CRC-32C  |
        +-----------------+-----------------+---------+---- ... ------+---- ... -----+----------+
               2                  6              2        N bytes        0 or more        4
```

### 3.2 With encryption (flag `0x02` set)

A 21-byte KDF block is inserted between `transferLength` and `metaLen`.

```
 offset  0 ............ 18    19       20           24            40        42            42+N        end-4    end
        +--------------------+--------+------------+-------------+---------+--- ... -----+--- ... ---+---------+
        | same 19 bytes as   | kdf id | iterations |    salt     | metaLen |  metadata   | extensions| CRC-32C |
        | in section 3.1     |        |            |             |         | ciphertext  |           |         |
        +--------------------+--------+------------+-------------+---------+--- ... -----+--- ... ---+---------+
                 19              1          4            16           2        N bytes     0 or more      4
```

### 3.3 Fields

| Offset         | Size     | Field                    | Valid values                                                                                   |
| -------------- | -------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| 0              | 1        | magic                    | `0x50`                                                                                         |
| 1              | 1        | version and type         | `0x10`                                                                                         |
| 2              | 4        | session id               | u32                                                                                            |
| 6              | 1        | flags                    | bit mask, see below; bits other than `0x07` MUST be zero                                       |
| 7              | 1        | transport                | 0 sequential, 1 RLF, 2 LT                                                                      |
| 8              | 1        | compression              | 0 none, 1 DEFLATE                                                                              |
| 9              | 2        | symbolSize (`T`)         | 1 to 4096                                                                                      |
| 11             | 2        | maxBlockSymbols (`Kmax`) | 1 to 8192                                                                                      |
| 13             | 6        | transferLength (`L`)     | u48, 0 to 2^40; at least 16 when encrypted                                                     |
| 19             | 1        | kdf id                   | present only when encrypted; MUST be 1 (PBKDF2-HMAC-SHA256)                                    |
| 20             | 4        | iterations               | present only when encrypted; u32, 100,000 to 10,000,000                                        |
| 24             | 16       | salt                     | present only when encrypted                                                                    |
| 19 or 40       | 2        | metaLen (`N`)            | u16; 40 to 220 when not encrypted, 56 to 236 when encrypted                                    |
| 21 or 42       | N        | metadata                 | file metadata structure (section 4), or its AES-256-GCM ciphertext followed by the 16-byte tag |
| after metadata | variable | extensions               | zero or more TLV records (section 5), up to the CRC                                            |
| end-4          | 4        | CRC-32C                  | over all preceding bytes                                                                       |

Flags:

| Bit    | Name         | Meaning                                                                                               |
| ------ | ------------ | ----------------------------------------------------------------------------------------------------- |
| `0x01` | COMPRESSED   | The payload was compressed. MUST be set if and only if `compression` is not 0.                        |
| `0x02` | ENCRYPTED    | The KDF block is present; metadata and payload are AES-256-GCM ciphertexts.                           |
| `0x04` | BUNDLE       | Informational: the original file is a ZIP archive bundling several files. Does not change processing. |
| `0xf8` | (unassigned) | MUST be zero; a manifest with any of these bits set is rejected.                                      |

Additional constraint: the number of blocks, `ceil(ceil(L / T) / Kmax)`, MUST NOT exceed 65535.

Sizes: a manifest without extensions is between 65 and 245 bytes when not encrypted and between 102 and 282 bytes when encrypted. A MANIFEST packet longer than 4112 bytes in total (the same ceiling as a DATA packet) is rejected with `limit`; this bounds the extension area. In practice the packet must also fit one optical frame.

The first 19 bytes (not encrypted) or 40 bytes (encrypted) are also the associated data of the AES-GCM operations (SPECIFICATION.md section 9.3).

### 3.4 Validation order

After the common checks of section 1.1:

1. Fewer than 21 bytes before the CRC: `too-short`.
2. Total length above 4112 bytes: `limit`.
3. Unknown transport id: `malformed`.
4. If the ENCRYPTED flag is set and fewer than 42 bytes precede the CRC: `too-short`.
5. `metaLen` extends past the start of the CRC: `malformed`.
6. Extension area: a record with fewer than 2 bytes left, or whose value extends past the start of the CRC: `malformed`. A record whose type has bit `0x80` set: `malformed` (no critical extension is defined in version 1).
7. Field validation, each failure reported as `malformed`: unknown flag bits; compression id not 0 or 1; COMPRESSED flag inconsistent with the compression id; `symbolSize`, `maxBlockSymbols` or `transferLength` out of range; more than 65535 blocks; kdf id not 1; iteration count out of range; encrypted with `transferLength` below 16; `metaLen` out of range.

The parser does not interpret the metadata. A clear metadata structure is decoded and checked by the receiver when it adopts the manifest; an encrypted one after the password has been supplied.

## 4. File metadata structure

```
 offset  0                6                    38        39              39+n      40+n            40+n+m
        +----------------+--- ... ------------+---------+---- ... ------+---------+---- ... ------+
        | originalLength |   SHA-256 digest   | nameLen |     name      | mimeLen |     mime      |
        +----------------+--- ... ------------+---------+---- ... ------+---------+---- ... ------+
               6               32 bytes            1        n bytes          1        m bytes
```

| Offset | Size | Field          | Valid values                              |
| ------ | ---- | -------------- | ----------------------------------------- |
| 0      | 6    | originalLength | u48, length in bytes of the original file |
| 6      | 32   | sha256         | SHA-256 of the original file              |
| 38     | 1    | nameLen (`n`)  | 0 to 120                                  |
| 39     | n    | name           | file name, UTF-8                          |
| 39+n   | 1    | mimeLen (`m`)  | 0 to 60                                   |
| 40+n   | m    | mime           | MIME type, UTF-8                          |

- Total length is exactly `40 + n + m`, between 40 and 220 bytes. A structure with trailing bytes, or shorter than its length fields require, is `malformed`.
- `name` and `mime` MUST be well-formed UTF-8; otherwise the structure is `malformed`.
- Lengths are byte counts, not character counts.
- When the session is encrypted, the structure is the plaintext of the metadata GCM message; the manifest carries `ciphertext || tag`, which is 16 bytes longer.
- Both strings are untrusted. The reference receiver sanitises them before exposing them (SPECIFICATION.md section 14) and substitutes `photon-file.bin` for a name that is empty after sanitising and `application/octet-stream` for a MIME type that does not match a conservative `type/subtype` pattern.

## 5. Extensions (TLV)

Zero or more records fill the space between the metadata and the CRC.

```
        +--------+--------+---- ... ----+
        |  type  | length |    value    |
        +--------+--------+---- ... ----+
            1        1     length bytes
```

| Size   | Field  | Values                                                  |
| ------ | ------ | ------------------------------------------------------- |
| 1      | type   | bit `0x80`: critical bit; bits `0x7f`: extension number |
| 1      | length | 0 to 255                                                |
| length | value  | opaque                                                  |

- Critical bit set (types `0x80` to `0xff`): a receiver that does not understand the extension MUST reject the whole manifest. Version 1 defines no extensions, so a version 1 receiver rejects every manifest that carries a critical extension (`malformed`).
- Critical bit clear (types `0x00` to `0x7f`): a receiver that does not understand the extension MUST ignore it and process the manifest normally.
- Records are parsed until the CRC is reached exactly. A truncated record makes the manifest `malformed`.
- No extension type is assigned in version 1 and the reference sender emits none.
- Extensions are covered by the CRC but not by the AES-GCM associated data.

## 6. Worked examples

All packets below are taken verbatim from `test-vectors/vectors.json`. The session parameters are: session id `0x0badc0de`, `symbolSize` 64, `maxBlockSymbols` 4, original file of 300 bytes with `file[i] = (7*i + 13) mod 256`, file name `vector.bin`, MIME type `application/octet-stream`. With `transferLength` 300 the block plan is `K = [3, 2]`.

### 6.1 MANIFEST, RLF transport (`transfers.rlf.manifest`, 99 bytes)

```
50100badc0de0001000040000400000000012c004a00000000012c7495878241a999f52387ddea03e7c4283a
0bb25da1c14d09d8fd745cd909b0350a766563746f722e62696e186170706c69636174696f6e2f6f63746574
2d73747265616d6445b213
```

| Offset | Size | Hex                                                                | Field                    | Value                        |
| ------ | ---- | ------------------------------------------------------------------ | ------------------------ | ---------------------------- |
| 0      | 1    | `50`                                                               | magic                    | `P`                          |
| 1      | 1    | `10`                                                               | version and type         | version 1, type 0 (MANIFEST) |
| 2      | 4    | `0badc0de`                                                         | session id               | 0x0badc0de                   |
| 6      | 1    | `00`                                                               | flags                    | none                         |
| 7      | 1    | `01`                                                               | transport                | 1 (RLF)                      |
| 8      | 1    | `00`                                                               | compression              | 0 (none)                     |
| 9      | 2    | `0040`                                                             | symbolSize               | 64                           |
| 11     | 2    | `0004`                                                             | maxBlockSymbols          | 4                            |
| 13     | 6    | `00000000012c`                                                     | transferLength           | 300                          |
| 19     | 2    | `004a`                                                             | metaLen                  | 74                           |
| 21     | 6    | `00000000012c`                                                     | metadata: originalLength | 300                          |
| 27     | 32   | `7495878241a999f52387ddea03e7c4283a0bb25da1c14d09d8fd745cd909b035` | metadata: sha256         | SHA-256 of the 300-byte file |
| 59     | 1    | `0a`                                                               | metadata: nameLen        | 10                           |
| 60     | 10   | `766563746f722e62696e`                                             | metadata: name           | `vector.bin`                 |
| 70     | 1    | `18`                                                               | metadata: mimeLen        | 24                           |
| 71     | 24   | `6170706c69636174696f6e2f6f637465742d73747265616d`                 | metadata: mime           | `application/octet-stream`   |
| 95     | 4    | `6445b213`                                                         | CRC-32C                  | over bytes 0 to 94           |

There are no extensions: the metadata ends at offset 95, where the CRC starts. `metaLen` is `40 + 10 + 24 = 74`.

The sequential and LT manifests of the same file (`transfers.seq.manifest`, `transfers.lt.manifest`) differ only in the transport byte at offset 7 (`00` and `02`) and in the CRC (`63507c40` and `6d7be0e6`).

### 6.2 DATA, source symbol (`transfers.rlf.source_b0_e0`, 80 bytes)

```
50110badc0de0000000000000d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6
edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6575ba5a4
```

| Offset | Size | Hex                 | Field            | Value                                 |
| ------ | ---- | ------------------- | ---------------- | ------------------------------------- |
| 0      | 1    | `50`                | magic            |                                       |
| 1      | 1    | `11`                | version and type | version 1, type 1 (DATA)              |
| 2      | 4    | `0badc0de`          | session id       |                                       |
| 6      | 2    | `0000`              | block            | 0                                     |
| 8      | 4    | `00000000`          | ESI              | 0 (source symbol, since 0 < K[0] = 3) |
| 12     | 64   | `0d141b22...b8bfc6` | payload          | bytes 0 to 63 of the transfer payload |
| 76     | 4    | `575ba5a4`          | CRC-32C          | over bytes 0 to 75                    |

Source packets are identical for all three transports.

### 6.3 DATA, last source symbol with padding (`transfers.rlf.source_b1_last`, 80 bytes)

```
50110badc0de0001000000010d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6
edf4fb020910171e252c333a00000000000000000000000000000000000000000c776ee5
```

| Offset | Size | Hex                    | Field                   | Value                                           |
| ------ | ---- | ---------------------- | ----------------------- | ----------------------------------------------- |
| 0      | 2    | `5011`                 | magic, version and type | DATA                                            |
| 2      | 4    | `0badc0de`             | session id              |                                                 |
| 6      | 2    | `0001`                 | block                   | 1                                               |
| 8      | 4    | `00000001`             | ESI                     | 1 (the last source symbol of block 1, K[1] = 2) |
| 12     | 44   | `0d141b22...2c333a`    | payload, data part      | bytes 256 to 299 of the transfer payload        |
| 56     | 20   | `00` repeated 20 times | payload, padding        | zero padding up to 64 bytes                     |
| 76     | 4    | `0c776ee5`             | CRC-32C                 |                                                 |

This is global symbol `start[1] + 1 = 4`. The payload on the wire is always `symbolSize` bytes.

### 6.4 DATA, RLF repair symbol (`transfers.rlf.repair_b0_K`, 80 bytes)

```
50110badc0de000000000003c0c0c0c0c0c0c0c0404040404040404040c0c0c0c0c0c0c0c0c0404040404040
404040c0c0c0c0c0c0c0c0c0404040404040404040c0c0c0c0c0c0c0c0c0c0409c6c0d15
```

| Offset | Size | Hex                 | Field                   | Value                                          |
| ------ | ---- | ------------------- | ----------------------- | ---------------------------------------------- |
| 0      | 2    | `5011`              | magic, version and type | DATA                                           |
| 2      | 4    | `0badc0de`          | session id              |                                                |
| 6      | 2    | `0000`              | block                   | 0                                              |
| 8      | 4    | `00000003`          | ESI                     | 3 (first repair symbol, since K[0] = 3)        |
| 12     | 64   | `c0c0c0c0...c0c040` | payload                 | source symbol 0 XOR source symbol 1 of block 0 |
| 76     | 4    | `9c6c0d15`          | CRC-32C                 |                                                |

For session `0x0badc0de`, block 0, ESI 3, `K = 3`, the RLF coefficient vector selects source symbols 0 and 1. The first payload byte is `0x0d XOR 0xcd = 0xc0` (`file[0] = 0x0d`, `file[64] = 0xcd`).

Other repair packets in the vectors, with the neighbour sets they are built from:

| Vector                         | Block | ESI  | K   | Neighbours | First payload bytes |
| ------------------------------ | ----- | ---- | --- | ---------- | ------------------- |
| `transfers.rlf.repair_b0_K`    | 0     | 3    | 3   | 0, 1       | `c0c0c0c0`          |
| `transfers.rlf.repair_b0_K1`   | 0     | 4    | 3   | 1          | `cdd4dbe2`          |
| `transfers.rlf.repair_b1_1000` | 1     | 1000 | 2   | 0          | `4d545b62`          |
| `transfers.lt.repair_b0_K`     | 0     | 3    | 3   | 1, 2       | `40404040`          |
| `transfers.lt.repair_b0_K1`    | 0     | 4    | 3   | 0, 1, 2    | `4d545b62`          |
| `transfers.lt.repair_b1_1000`  | 1     | 1000 | 2   | 0          | `4d545b62`          |

A repair symbol may consist of a single source symbol, as in three of these rows.

### 6.5 MANIFEST, encrypted (`encrypted.manifest`, 136 bytes)

Same file and parameters as above, RLF transport, password `correct horse battery staple`, 100,000 PBKDF2 iterations, salt `0102030405060708090a0b0c0d0e0f10` (fixed for reproducibility; real senders use a random salt).

```
50100badc0de0201000040000400000000013c01000186a00102030405060708090a0b0c0d0e0f10005a76b3
4faf773327bacc79d3b876edb72fa6a5b5db3807f59f9e75993676f89ed30367967884163660ed21b3403c22
d894480b4b36d07743049e205eb43df19a2e8ded3e2f9e69475453fb55198cbd374fd0afd0ba5e3150204862
a1c52ec5
```

| Offset | Size | Hex                                | Field               | Value                                              |
| ------ | ---- | ---------------------------------- | ------------------- | -------------------------------------------------- |
| 0      | 1    | `50`                               | magic               |                                                    |
| 1      | 1    | `10`                               | version and type    | MANIFEST                                           |
| 2      | 4    | `0badc0de`                         | session id          |                                                    |
| 6      | 1    | `02`                               | flags               | ENCRYPTED                                          |
| 7      | 1    | `01`                               | transport           | RLF                                                |
| 8      | 1    | `00`                               | compression         | none                                               |
| 9      | 2    | `0040`                             | symbolSize          | 64                                                 |
| 11     | 2    | `0004`                             | maxBlockSymbols     | 4                                                  |
| 13     | 6    | `00000000013c`                     | transferLength      | 316 (300 bytes of ciphertext plus the 16-byte tag) |
| 19     | 1    | `01`                               | kdf id              | PBKDF2-HMAC-SHA256                                 |
| 20     | 4    | `000186a0`                         | iterations          | 100000                                             |
| 24     | 16   | `0102030405060708090a0b0c0d0e0f10` | salt                |                                                    |
| 40     | 2    | `005a`                             | metaLen             | 90 (74 bytes of ciphertext plus the 16-byte tag)   |
| 42     | 74   | `76b34faf...475453fb`              | metadata ciphertext | AES-256-GCM, nonce `000000000000000000000001`      |
| 116    | 16   | `55198cbd374fd0afd0ba5e3150204862` | metadata tag        |                                                    |
| 132    | 4    | `a1c52ec5`                         | CRC-32C             | over bytes 0 to 131                                |

The associated data for both GCM operations is bytes 0 to 39:

```
50100badc0de0201000040000400000000013c01000186a00102030405060708090a0b0c0d0e0f10
```

Decrypting the metadata with the derived key yields the same 74-byte structure as in section 6.1 (`00000000012c7495...73747265616d`).

The corresponding first DATA packet, `encrypted.source_b0_e0`, carries bytes 0 to 63 of the payload ciphertext (`6417caca...16f9aa55`). The payload ciphertext is the 300 file bytes encrypted with nonce `000000000000000000000002`, followed by its tag; its 316 bytes form 5 symbols in blocks `K = [3, 2]`.

### 6.6 MANIFEST, compressed (`compressed.manifest`, 83 bytes)

Original file: the 900 ASCII bytes `abcabcabc` repeated 100 times, name `text.txt`, MIME type `text/plain`, compression forced.

```
50100badc0de0101010040000400000000000c003a000000000384b68f582fa63fb04d5b5bb821eaf7d13e5e
edb3d9ac3bf9aade4a1ae2a13d7f4208746578742e7478740a746578742f706c61696e39a6de27
```

| Offset | Size | Hex                                                                | Field                    | Value                             |
| ------ | ---- | ------------------------------------------------------------------ | ------------------------ | --------------------------------- |
| 0      | 2    | `5010`                                                             | magic, version and type  | MANIFEST                          |
| 2      | 4    | `0badc0de`                                                         | session id               |                                   |
| 6      | 1    | `01`                                                               | flags                    | COMPRESSED                        |
| 7      | 1    | `01`                                                               | transport                | RLF                               |
| 8      | 1    | `01`                                                               | compression              | DEFLATE                           |
| 9      | 2    | `0040`                                                             | symbolSize               | 64                                |
| 11     | 2    | `0004`                                                             | maxBlockSymbols          | 4                                 |
| 13     | 6    | `00000000000c`                                                     | transferLength           | 12 (size of the DEFLATE stream)   |
| 19     | 2    | `003a`                                                             | metaLen                  | 58                                |
| 21     | 6    | `000000000384`                                                     | metadata: originalLength | 900                               |
| 27     | 32   | `b68f582fa63fb04d5b5bb821eaf7d13e5eedb3d9ac3bf9aade4a1ae2a13d7f42` | metadata: sha256         | SHA-256 of the 900 original bytes |
| 59     | 1    | `08`                                                               | metadata: nameLen        | 8                                 |
| 60     | 8    | `746578742e747874`                                                 | metadata: name           | `text.txt`                        |
| 68     | 1    | `0a`                                                               | metadata: mimeLen        | 10                                |
| 69     | 10   | `746578742f706c61696e`                                             | metadata: mime           | `text/plain`                      |
| 79     | 4    | `39a6de27`                                                         | CRC-32C                  |                                   |

The whole transfer payload fits one symbol. `compressed.source_b0_e0` carries the 12-byte raw DEFLATE stream `4b4c4a1e45a368140d200200` followed by 52 zero bytes of padding. Inflating the 12 bytes as a raw RFC 1951 stream yields the 900 original bytes.

## 7. Invalid examples

The `invalid` array of the vectors lists inputs a parser MUST reject, with the required error code. All but the last two are 80-byte mutations of the DATA packet of section 6.2.

| Name in the vectors                     | Difference from the valid packet                   | Required code         |
| --------------------------------------- | -------------------------------------------------- | --------------------- |
| `bad magic`                             | byte 0 is `51` instead of `50`                     | `bad-magic`           |
| `unsupported version 2`                 | byte 1 is `21` instead of `11`                     | `unsupported-version` |
| `corrupted payload byte (CRC mismatch)` | byte 20 (payload offset 8) is `00` instead of `45` | `bad-crc`             |
| `truncated`                             | only the first 8 bytes, `50110badc0de0000`         | `too-short`           |
| `empty`                                 | zero bytes                                         | `too-short`           |

Full packets:

```
bad magic
51110badc0de0000000000000d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6
edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6575ba5a4

unsupported version 2
50210badc0de0000000000000d141b222930373e454c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6
edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6575ba5a4

corrupted payload byte (CRC mismatch)
50110badc0de0000000000000d141b222930373e004c535a61686f767d848b9299a0a7aeb5bcc3cad1d8dfe6
edf4fb020910171e252c333a41484f565d646b727980878e959ca3aab1b8bfc6575ba5a4
```

Notes:

- In the first two examples the CRC trailer was not recomputed. They are still classified as `bad-magic` and `unsupported-version`, because those checks precede the CRC check (section 1.1).
- Hex strings in the vectors file are unbroken; the line breaks above are for layout only.

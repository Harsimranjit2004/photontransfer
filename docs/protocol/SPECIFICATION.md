# POTP version 1 specification

Photon Optical Transfer Protocol (POTP) version 1 is the wire protocol used by PhotonTransfer to send one file from a screen to a camera as a sequence of QR codes.

This document is normative. It describes the behaviour of the reference implementation in `packages/core` and `packages/qr`; where this text and the reference implementation disagree, the implementation and the golden vectors in `test-vectors/vectors.json` take precedence and the disagreement is a documentation bug.

Companion documents:

- [PACKET_FORMAT.md](PACKET_FORMAT.md): byte-level layouts and annotated examples.
- [SESSION_LIFECYCLE.md](SESSION_LIFECYCLE.md): sender and receiver states.
- [ERROR_HANDLING.md](ERROR_HANDLING.md): error codes and handling of malformed input.
- [COMPATIBILITY.md](COMPATIBILITY.md): versioning, registries and an implementation checklist.

## 1. Scope and goals

POTP carries exactly one byte string (a file, or an archive of several files) from one sender to any number of receivers over a one-way optical channel.

- The channel is one-way. There is no reverse channel, no acknowledgement and no negotiation. Every decision (symbol size, transport, compression, encryption, frame rate) is taken by the sender before transmission starts.
- The channel loses frames. A receiver sees an arbitrary subset of the transmitted frames, in transmission order or not, possibly with repetitions. Frames that are decoded with errors are detected by a per-packet checksum and discarded, so the channel is treated as an erasure channel.
- A receiver may join late. Transmission is an endless loop; a receiver that starts watching at any frame can complete the transfer without the sender restarting.
- The received file is accepted only after an end-to-end SHA-256 check.

Out of scope: discovery, pairing, multi-file framing (a bundle is a single opaque payload), resumption across sessions, and sender authentication.

## 2. Terminology

| Term             | Meaning                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Original file    | The byte string the user asked to send. Its length is `originalLength`.                                                                                                              |
| Transfer payload | The byte string that is actually split into symbols: the original file after optional compression and optional encryption. Its length is `transferLength` (`L`).                     |
| Session          | One transmission of one transfer payload, identified by a 32-bit session id carried in every packet.                                                                                 |
| Packet           | A POTP protocol data unit: a MANIFEST packet or a DATA packet. One packet is carried by one optical frame.                                                                           |
| Frame            | One displayed QR code carrying exactly one packet.                                                                                                                                   |
| Symbol           | A unit of `symbolSize` (`T`) bytes. A source symbol is a slice of the transfer payload. An encoding symbol is what a DATA packet carries: either a source symbol or a repair symbol. |
| Repair symbol    | The bytewise XOR of a deterministic subset of the source symbols of one block.                                                                                                       |
| Block            | A contiguous group of source symbols that is encoded and decoded independently. Block `b` has `K[b]` source symbols.                                                                 |
| ESI              | Encoding symbol identifier, a 32-bit unsigned integer. Within a block, `ESI < K` names source symbol number `ESI`; `ESI >= K` names a repair symbol.                                 |
| Manifest         | The packet that describes the session: transport, sizes, encryption parameters and file metadata.                                                                                    |
| Transport        | The rule that defines repair symbols: 0 sequential, 1 RLF, 2 LT.                                                                                                                     |

## 3. Conventions

- The key words MUST, MUST NOT, REQUIRED, SHALL, SHALL NOT, SHOULD, SHOULD NOT, RECOMMENDED, MAY and OPTIONAL are to be interpreted as described in RFC 2119.
- All multi-byte integers on the wire are unsigned and big-endian (most significant byte first). Field widths used are 8, 16, 32 and 48 bits.
- Byte offsets are zero-based.
- `floor(x)` and `ceil(x)` are the usual integer rounding functions. `a mod b` is the non-negative remainder.
- "u32 arithmetic" means arithmetic modulo 2^32 on unsigned 32-bit integers.
- `bitlen(x)` is the number of bits needed to write the non-negative integer `x` in binary, with `bitlen(0) = 0` (for example `bitlen(8) = 4`).
- XOR of two symbols is bytewise XOR of two byte strings of length `T`.
- Hexadecimal byte strings are written without separators, lower case.

## 4. Processing pipeline

### 4.1 Sender

The sender performs the following steps once, before the first frame:

1. Hash. Compute `digest = SHA-256(original file)`.
2. Compress (optional, section 10). Either keep the original bytes (compression id 0) or replace them with a raw DEFLATE stream (RFC 1951, compression id 1).
3. Choose a session id: 32 bits from a cryptographically secure random source.
4. Build the manifest header fields (session id, flags, transport, compression id, symbol size, maximum block symbols, transfer length and, if encrypting, the KDF parameters). `transferLength` is the length of the output of step 2, plus 16 if encrypting.
5. Build the file metadata structure (original length, digest, file name, MIME type; see PACKET_FORMAT.md).
6. Encrypt (optional, section 9). With a password, derive a key and replace both the metadata structure and the payload with their AES-256-GCM ciphertexts (ciphertext followed by the 16-byte tag).
7. Serialise the MANIFEST packet. It MUST fit in one optical frame.
8. Partition the transfer payload into source symbols and blocks (section 5).

After that the sender emits an endless sequence of frames (section 8). Each frame is a pure function of the frame index.

The reference sender sanitises the file name before step 5 and shortens it so that the manifest fits the frame capacity; this is sender policy and is not visible to receivers other than through the resulting name.

### 4.2 Receiver

The receiver inverts the pipeline:

1. Extract a packet from each optical frame (section 13) and validate it (PACKET_FORMAT.md, ERROR_HANDLING.md).
2. Adopt the first acceptable manifest; buffer DATA packets that arrive earlier (SESSION_LIFECYCLE.md).
3. Decode each block from the DATA packets (section 7).
4. Reassemble the transfer payload: concatenate the source symbols of all blocks in block order and truncate to `transferLength` bytes.
5. If the session is encrypted, decrypt and authenticate the payload with AES-256-GCM.
6. If the session is compressed, inflate the result to exactly `originalLength` bytes. Otherwise the result MUST be exactly `originalLength` bytes long.
7. Compute SHA-256 of the result and compare it with the digest from the metadata.

A receiver MUST NOT report success, and MUST NOT release any reconstructed bytes to the user, before step 7 has matched.

## 5. Block partitioning

Inputs: `L = transferLength`, `T = symbolSize`, `Kmax = maxBlockSymbols`, all taken from the manifest.

```
Kt = ceil(L / T)            total number of source symbols
Z  = ceil(Kt / Kmax)        number of blocks
if Z > 0:
    small  = floor(Kt / Z)
    larger = Kt mod Z
    for b in 0 .. Z-1:
        K[b]     = small + (1 if b < larger else 0)
        start[b] = K[0] + K[1] + ... + K[b-1]
```

- Block sizes differ by at most one symbol; the first `larger` blocks have one symbol more.
- Global source symbol `g` (`0 <= g < Kt`) is bytes `g*T .. g*T + T - 1` of the transfer payload. Source symbol `i` of block `b` is global symbol `start[b] + i`.
- The last global symbol is padded with zero bytes to length `T` if `L` is not a multiple of `T`. Padding is part of the symbol for the purpose of forming repair symbols and is transmitted. The receiver discards it when truncating to `L` bytes.
- Every DATA packet carries exactly `T` payload bytes, including packets carrying the padded last symbol.
- If `L = 0` then `Kt = 0` and `Z = 0`: there are no blocks and no DATA packets. The session consists of the manifest alone.

Constraints (enforced when a manifest is parsed):

| Quantity                 | Range                         |
| ------------------------ | ----------------------------- |
| `T` (symbolSize)         | 1 to 4096                     |
| `Kmax` (maxBlockSymbols) | 1 to 8192                     |
| `L` (transferLength)     | 0 to 2^40 (1,099,511,627,776) |
| `Z` (block count)        | at most 65535                 |

Example (golden vectors): `L = 300`, `T = 64`, `Kmax = 4` gives `Kt = 5`, `Z = 2`, `K = [3, 2]`, `start = [0, 3]`. The last symbol holds 44 payload bytes and 20 zero bytes.

## 6. Packets

There are two packet types, MANIFEST (type 0) and DATA (type 1). Both start with a 6-byte common header (magic `0x50`, a version/type byte, the session id) and end with a CRC-32C of everything before it. Layouts, field ranges and the validation order are specified in PACKET_FORMAT.md.

A DATA packet identifies its encoding symbol by `(block, ESI)` and carries `T` bytes. The meaning of an ESI depends on the transport named in the manifest (section 7).

## 7. Transports and encoding symbols

The manifest names one transport for the whole session:

| Id  | Name                                            | Repair symbols |
| --- | ----------------------------------------------- | -------------- |
| 0   | `seq` (sequential)                              | none           |
| 1   | `rlf` (dense random linear fountain over GF(2)) | section 7.3    |
| 2   | `lt` (LT code)                                  | section 7.4    |

Rules common to all transports:

- For `ESI < K[b]`, the encoding symbol is source symbol `ESI` of block `b`, unmodified. The coded transports are therefore systematic.
- For `ESI >= K[b]`, the encoding symbol is the XOR of the source symbols of block `b` whose indices are in a neighbour set `N(session, b, ESI, K[b])`. The neighbour set is a deterministic function defined below; sender and receiver compute it independently and MUST obtain identical results.
- Blocks are independent. A repair symbol never combines symbols of different blocks.
- Any 32-bit ESI `>= K[b]` is a valid repair ESI for transports 1 and 2.

All randomness is derived from the three functions in section 7.1, which use only u32 arithmetic, and (for LT) from IEEE-754 double precision arithmetic in a fixed evaluation order.

### 7.1 Pseudo-random functions

`fmix32` is the 32-bit finaliser of MurmurHash3. All operations are on u32; `>>` is a logical right shift and `*` is multiplication modulo 2^32:

```
fmix32(h):
    h = h XOR (h >> 16)
    h = h * 0x85ebca6b
    h = h XOR (h >> 13)
    h = h * 0xc2b2ae35
    h = h XOR (h >> 16)
    return h
```

`symbolSeed` maps a symbol identity to a 32-bit seed. `session` is the 32-bit session id, `block` the 16-bit block number, `esi` the 32-bit ESI; `+` is addition modulo 2^32:

```
symbolSeed(session, block, esi):
    s = fmix32(session XOR 0x50544f50)
    s = fmix32(s + block)
    s = fmix32(s XOR esi)
    return s
```

`streamWord` returns the `i`-th 32-bit word (`i >= 0`) of the pseudo-random stream of a seed:

```
streamWord(seed, i):
    return fmix32(seed + (i + 1) * 0x9e3779b9)
```

Both the multiplication and the addition are modulo 2^32.

Test values: `fmix32(0) = 0`, `fmix32(1) = 1364076727`, `fmix32(0xdeadbeef) = 233162409`; `symbolSeed(0x0badc0de, 1, 7) = 267064117`; `streamWord(42, 0..2) = 939911724, 3948730756, 321366731`.

### 7.2 Transport 0: sequential

There are no repair symbols. Only ESIs `0 .. K[b]-1` exist. A receiver MUST reject a DATA packet with `ESI >= K[b]` in a sequential session (reason `bad-esi`). A block is complete when every one of its source symbols has been received. The sender repeats the source symbols cyclically (section 8).

### 7.3 Transport 1: RLF

A repair symbol includes each source symbol of its block independently with probability 1/2. The selection is expressed as a bit vector of `K` bits stored in `W = ceil(K / 32)` 32-bit words; bit `j mod 32` (bit 0 is the least significant bit) of word `floor(j / 32)` selects source symbol `j`.

```
rlfCoefficients(session, block, esi, K):
    W    = ceil(K / 32)
    seed = symbolSeed(session, block, esi)
    for i in 0 .. W-1:
        w = streamWord(seed, i)
        if i == W-1 and (K mod 32) != 0:
            w = w AND (2^(K mod 32) - 1)        keep only the low (K mod 32) bits
        v[i] = w
    if every v[i] is zero:
        j = esi mod K
        set bit (j mod 32) of v[floor(j / 32)]   the vector becomes the single symbol j
    return v
```

- Last-word masking: when `K` is not a multiple of 32, the bits of the last word at positions `K mod 32` and above are cleared, so no bit selects a non-existent symbol.
- All-zero fallback: if the masked vector selects nothing, the repair symbol is defined to be source symbol `esi mod K` alone. A repair symbol is therefore never the all-zero symbol by construction.

The neighbour set is `N = { j : bit j of v is set }` and the repair symbol is the XOR of those source symbols.

Test values (session `0x0badc0de`): `rlfCoefficients(block 0, esi 4, K 4) = [1]`; `rlfCoefficients(block 0, esi 100, K 70) = [917485052, 331064857, 30]`.

### 7.4 Transport 2: LT

A repair symbol is the XOR of `d` distinct source symbols, where the degree `d` is drawn from a fixed distribution that depends only on `K`, and the neighbours are drawn uniformly.

#### 7.4.1 Degree distribution

The distribution has the shape of a robust soliton distribution with integer-derived parameters. It MUST be computed in IEEE-754 binary64 (double precision) arithmetic, with the operations in exactly the order written, because the resulting table is compared against a pseudo-random number and a one-ulp difference can change a degree.

```
S = min(K, max(2, floor( (floor(sqrt(K)) * (bitlen(K) + 1)) / 14 )))
M = max(1, floor(K / S))
```

`S` and `M` are integers. `floor(sqrt(K))` is the integer square root of `K`; the product and the division by 14 are exact integer operations followed by `floor`.

For `d = 1 .. K`, in doubles:

```
rho(d) = 1 / K                      if d == 1
         1 / (d * (d - 1))          if d >= 2

tau(d) = S / (K * d)                if d < M
         ((S * 0.7) * bitlen(2 * S)) / K     if d == M      (the spike)
         0                          if d > M

p(d)   = rho(d) + tau(d)
```

Evaluation order matters:

- `tau(d)` for `d < M` is one division of `S` by the product `K * d`.
- The spike is `S` multiplied by the double constant `0.7`, that product multiplied by the integer `bitlen(2 * S)`, and the result divided by `K`.
- When `M = 1`, `d = 1` takes the spike branch (the test `d < M` is evaluated first and is false).

Normalisation and cumulative distribution:

```
Zsum = 0
for d = 1 .. K:  Zsum = Zsum + p(d)          accumulate in increasing d, one addition per d
acc = 0
for d = 1 .. K:
    acc = acc + p(d) / Zsum
    cdf[d] = acc
```

Each `p(d)` is the single double `rho(d) + tau(d)`; that same value is added to `Zsum` and later divided by `Zsum`. The final `cdf[K]` is approximately, not necessarily exactly, 1.

Test value: for `K = 8` (`S = 2`, `M = 4`) the table is

```
cdf[1..8] = 0.18907563025210083, 0.5042016806722689, 0.6302521008403361,
            0.9369747899159664,  0.9621848739495799, 0.9789915966386555,
            0.9909963985594239,  1.0000000000000002
```

An implementation SHOULD compare its table for this `K` bit-for-bit before relying on it.

#### 7.4.2 Degree and neighbour selection

```
ltNeighbors(session, block, esi, K):
    seed = symbolSeed(session, block, esi)
    u    = streamWord(seed, 0) / 4294967296        a double in [0, 1)
    d    = the smallest d in 1 .. K with u < cdf[d]; K if there is none
    if d >= K:
        return [0, 1, ..., K-1]                     no further stream words are consumed
    N = empty list
    i = 1
    while length(N) < d:
        j = streamWord(seed, i) mod K
        if j is not in N: append j to N
        i = i + 1
    return N
```

- `u` is the exact quotient of a u32 by 2^32, which is exactly representable as a double.
- The comparison is a strict `u < cdf[d]`.
- Neighbour candidates use stream words 1, 2, 3, ... in order. A candidate that repeats an already chosen neighbour is skipped and the next stream word is used. The reduction is a plain `mod K` of the u32 value.
- The order of the neighbours does not affect the repair symbol.

Test values (session `0x0badc0de`, block 0, `K = 8`), ESIs 8 to 15: `[3]`, `[4,7,5]`, `[2,6]`, `[6,7]`, `[0,4,5]`, `[0]`, `[0,3,5,4]`, `[1]`.

### 7.5 Decoding

The decoding algorithm is not part of the protocol; only the definition of the encoding symbols is. Any method that solves the linear system over GF(2) is conforming. Notes on the reference receiver:

- Sequential: stores each source symbol once.
- RLF: online Gaussian elimination over GF(2). A block is solved exactly when the received coefficient vectors reach rank `K`.
- LT: the same Gaussian elimination by default (maximum-likelihood decoding), or optionally a belief-propagation ("peeling") decoder. The choice is local to the receiver.

A receiver that needs `K` linearly independent symbols may have to receive more than `K` distinct symbols; the number of extra symbols is probabilistic and this specification states no bound.

## 8. Frame schedule

The reference sender defines frame `n` (`n >= 0`) as follows. `I` is the manifest interval (an integer `>= 2`, default 23), `Kt` and `Z` are as in section 5.

```
frame(n):
    if Kt == 0 or n mod I == 0:
        return MANIFEST
    d = n - floor(n / I) - 1                 index among data frames, 0-based
    if transport == seq or d < Kt:
        g = d mod Kt                          systematic pass over global source symbols
        b = the block with start[b] <= g < start[b] + K[b]
        return DATA(b, g - start[b])
    r     = d - Kt                            repair rounds
    round = floor(r / Z)
    b     = ((r mod Z) + (fmix32(round) mod Z)) mod Z
    return DATA(b, K[b] + round)
```

`fmix32` is the function of section 7.1 applied to the round number as a u32.

In words: one manifest every `I` frames starting with frame 0; the remaining frames first carry every source symbol once in global order; after that the sequential transport repeats the source symbols cyclically, while the coded transports emit repair symbols forever in rounds. Round `q` (`q = 0, 1, 2, ...`) consists of `Z` frames and carries one repair symbol for every block, the one with ESI `K[b] + q`. Within a round the blocks are visited in cyclic order starting from block `fmix32(q) mod Z`, so the starting block changes pseudo-randomly from round to round.

Two choices in this schedule guard against a periodic capture pattern. When the display runs faster than the camera can sample cleanly, the frames captured intact tend to follow a short repeating pattern. The default manifest interval is the prime 23 so that such a pattern cannot coincide with every manifest frame, as it could with a composite interval. The rotating start of the repair rounds prevents the same pattern from always missing the same block.

Example (`K = [3, 2]`, `I = 4`), frames 0 to 11, written as `block:ESI` or `M`:

```
seq:       M 0:0 0:1 0:2 M 1:0 1:1 0:0 M 0:1 0:2 1:0
rlf, lt:   M 0:0 0:1 0:2 M 1:0 1:1 0:3 M 1:2 1:3 0:4
```

The schedule is sender policy. A receiver MUST NOT rely on it: it MUST accept manifests and DATA packets in any order, with any repetition, any spacing between manifests, and any valid ESI. A sender MAY use a different schedule provided that:

- every manifest packet of a session is byte-for-byte identical (a receiver rejects a manifest that differs from the one it adopted);
- the manifest is repeated often enough for late joiners;
- for the sequential transport, every source symbol is repeated indefinitely.

## 9. Encryption

Encryption is optional and selected by the sender supplying a non-empty password. It is signalled by flag bit `0x02` and by the presence of the KDF block in the manifest.

### 9.1 Key derivation

```
key = PBKDF2-HMAC-SHA256(password_bytes, salt, iterations, 32 bytes)
```

- `password_bytes` is the UTF-8 encoding of the password after Unicode normalisation to NFKC. Both sides MUST apply NFKC before encoding.
- `salt` is 16 bytes and is carried in the manifest. A sender MUST generate it from a cryptographically secure random source, fresh for every session.
- `iterations` is carried in the manifest as a u32. A receiver MUST reject a manifest whose iteration count is below 100,000 or above 10,000,000. The reference sender uses 600,000 by default.
- The KDF id in the manifest MUST be 1. No other KDF is defined.
- The output is used directly as an AES-256 key.

### 9.2 Authenticated encryption

Cipher: AES-256-GCM with a 96-bit nonce and a 128-bit tag. Each ciphertext on the wire is the GCM ciphertext immediately followed by the 16-byte tag.

Two messages are encrypted under the session key:

| Message  | Nonce (12 bytes, hex)      | Plaintext                            | Where the result goes                    |
| -------- | -------------------------- | ------------------------------------ | ---------------------------------------- |
| Metadata | `000000000000000000000001` | the file metadata structure          | the metadata field of the manifest       |
| Payload  | `000000000000000000000002` | the (possibly compressed) file bytes | the transfer payload, split into symbols |

The payload is encrypted as one GCM message, not per symbol. `transferLength` is the plaintext length plus 16, and a receiver MUST reject an encrypted manifest whose `transferLength` is below 16.

The fixed nonces are safe because the key is unique to the session: it is derived from a salt that is random per session, so each key encrypts exactly these two messages and no (key, nonce) pair is ever used twice. This argument fails if a sender reuses a salt with the same password for different content; such reuse discloses the XOR of the plaintexts and allows forgery. The fixed-salt option of the reference sender exists only to make test vectors reproducible.

### 9.3 Associated data

Both messages use the same associated data (AAD): the bytes of the MANIFEST packet from offset 0 up to and including the last byte of the salt, that is the first 40 bytes of an encrypted manifest:

```
magic | version/type | session id | flags | transport | compression |
symbolSize | maxBlockSymbols | transferLength | kdf id | iterations | salt
```

Consequently any change to those fields makes both authentications fail. The AAD does not include the metadata length field, the metadata ciphertext, the extensions or the CRC.

### 9.4 What is and is not protected

| Data                                                                                              | Confidential | Authenticated (to holders of the password)                        |
| ------------------------------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------- |
| File contents                                                                                     | yes          | yes                                                               |
| File name, MIME type, original length, SHA-256 digest                                             | yes          | yes                                                               |
| Session id, flags, transport, compression id, symbol size, maximum block symbols, transfer length | no           | yes (AAD)                                                         |
| KDF id, iteration count, salt                                                                     | no           | yes (AAD)                                                         |
| Manifest extensions                                                                               | no           | no                                                                |
| DATA packet headers (session id, block, ESI)                                                      | no           | no (a modified symbol is caught when the payload tag is verified) |

`transferLength` reveals the size of the (compressed) file to within 16 bytes.

### 9.5 Receiver behaviour

- The password is checked by decrypting the metadata. If GCM authentication of the metadata fails, the password is wrong (or the manifest was altered); the receiver reports this as a wrong password and MAY let the user try again.
- The payload is decrypted only after every block has been decoded. If GCM authentication of the payload fails, the transfer has failed; the receiver MUST NOT output anything.
- Without encryption nothing is authenticated: the SHA-256 digest in a clear manifest detects corruption, not forgery.

## 10. Compression

| Compression id | Meaning                                                              |
| -------------- | -------------------------------------------------------------------- |
| 0              | none                                                                 |
| 1              | DEFLATE, raw stream as defined by RFC 1951 (no zlib or gzip wrapper) |

- Flag bit `0x01` MUST be set if and only if the compression id is not 0. A manifest violating this is rejected.
- Compression is applied to the whole original file, before encryption.
- The receiver inflates into a buffer of exactly `originalLength` bytes. Output beyond `originalLength` bytes is an error and stops decompression; a stream that ends with fewer bytes is an error; a corrupt stream is an error. `originalLength` is checked against the receiver's file size limit before the buffer is allocated.
- A sender MUST emit a complete DEFLATE stream whose output is exactly the original file and MUST NOT append bytes after the final DEFLATE block. The reference receiver ignores trailing bytes after the final block (this is harmless, because the SHA-256 of the output is still checked); other receivers MAY reject them.
- When the session is not compressed, the receiver requires `originalLength == transferLength` (minus 16 if encrypted) and refuses the manifest otherwise (`malformed`).

Whether to compress is sender policy. The reference sender never compresses an empty file; in automatic mode it compresses at DEFLATE level 6 and keeps the result only if it is at least 3% smaller than the original; for inputs larger than 1,048,576 bytes it first deflates a 262,144-byte sample from the middle of the file at level 1 and skips compression if the sample does not shrink by at least 1.5%. Receivers MUST NOT depend on any of this.

## 11. Integrity

Three independent mechanisms apply:

1. Per packet: CRC-32C (Castagnoli; reflected polynomial `0x82F63B78`, initial value `0xFFFFFFFF`, final XOR `0xFFFFFFFF`) over all packet bytes preceding the 4-byte trailer, stored big-endian. The check value for the ASCII string `123456789` is `0xE3069283`. A packet whose CRC does not match MUST be discarded. The CRC detects optical decoding errors; it is not a security mechanism.
2. Per session, when encrypted: the AES-GCM tags of the metadata and of the payload.
3. End to end: SHA-256 of the original file, carried in the metadata and compared with SHA-256 of the reconstructed file after decryption and decompression.

A receiver MUST NOT report success before the SHA-256 comparison has succeeded. If it fails, the receiver MUST discard the reconstructed data and report failure. Because a corrupted symbol cannot be located after it has been mixed into a block decoder, the reference receiver treats any failure at this stage as terminal for the session.

## 12. Receiver limits

A receiver MUST bound the resources an untrusted sender can make it commit, and MUST apply these bounds before allocating memory based on a received field. The reference receiver uses the following limits, all configurable:

| Limit               | Default                                                                                                       | Applies to                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `maxTransferBytes`  | 67,108,864 (64 MiB)                                                                                           | `transferLength` in the manifest                                           |
| `maxFileBytes`      | 268,435,456 (256 MiB)                                                                                         | `originalLength` in the metadata; also the decompression ceiling           |
| `maxPendingPackets` | 4096                                                                                                          | DATA packets buffered per session before its manifest is seen              |
| `maxPendingBytes`   | 8,388,608 (8 MiB)                                                                                             | bytes of DATA packets buffered per session before its manifest is seen     |
| `maxSessions`       | 4                                                                                                             | distinct sessions buffered before a manifest is adopted                    |
| `maxDecoderBytes`   | 4 times `maxTransferBytes`, but at least 33,554,432 (32 MiB); 268,435,456 with the default `maxTransferBytes` | estimated working memory of the block decoders, computed from the manifest |

The decoder memory estimate is computed from the manifest alone, before the manifest is adopted and before anything is allocated for the session. With the block plan of section 5:

```
need = sum over all blocks b of  K[b] * ( ceil(T / 4) * 4  +  ceil(K[b] / 32) * 4  +  8 )
```

The three terms are, per source symbol of a block: the symbol stored padded to a multiple of 4 bytes, one row of a `K[b]`-bit elimination matrix, and 8 bytes of bookkeeping. A manifest with `need` above `maxDecoderBytes` is refused. The formula reflects the reference decoders; a receiver with a different decoder SHOULD apply an equivalent bound of its own. The check exists because `transferLength` alone does not bound decoder memory: a manifest may combine a very small `symbolSize` with a large `maxBlockSymbols`, giving many blocks whose elimination matrices are far larger than their data.

Protocol-level maxima that hold regardless of configuration are listed in section 5 and in PACKET_FORMAT.md (including the 4112-byte ceiling on both packet types). What happens when a limit is exceeded is specified in ERROR_HANDLING.md.

## 13. Optical framing

One packet is carried by one QR Code symbol (ISO/IEC 18004 Model 2, versions 1 to 40, any error correction level). The QR version, error correction level and frame rate are chosen by the sender and are not signalled; the receiver learns them from the symbol itself. Two framings exist:

| Framing | QR mode           | QR content                                                                 |
| ------- | ----------------- | -------------------------------------------------------------------------- |
| binary  | byte mode         | the packet bytes, unmodified, one QR byte per packet byte                  |
| base45  | alphanumeric mode | the character `:` followed by the Base45 encoding (RFC 9285) of the packet |

Base45 as used here: each pair of bytes `(b0, b1)` forms `n = b0 * 256 + b1` and is written as three characters `c d e` with `n = c + 45*d + 2025*e`; a final unpaired byte `n` is written as two characters with `n = c + 45*d`. The alphabet, in value order 0 to 44, is `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:`. Test values: `AB` encodes to `BB8`, `Hello!!` to `%69 VD92EX0`, `base-45` to `UJCLQE7W581`.

A receiver tells the framings apart by the first byte of the decoded QR content:

- If the first byte is `0x3A` (`:`), the remainder is Base45. The receiver decodes it and MUST discard the frame if it is not canonical Base45 (a character outside the alphabet, a length that is 1 modulo 3, a three-character group with value above 65535, or a two-character group with value above 255).
- Otherwise, if the content is not empty, the content is the packet.

The two cases cannot collide because a packet always starts with the magic byte `0x50`. Content that is neither is handed to the packet parser and rejected there (`bad-magic`), or dropped if empty. A receiver SHOULD read the QR content as raw bytes (equivalently, as ISO 8859-1) and MUST NOT apply character set conversion to binary frames.

The largest packet a frame can carry is the QR byte-mode capacity for binary framing. For base45 framing with an alphanumeric capacity of `A` characters it is `floor((A-1)/3)*2`, plus 1 if `(A-1) mod 3 == 2`. Examples: version 22-L carries 1003 bytes binary or 972 bytes base45; version 40-L carries 2953 or 2863.

The reference sender sets `symbolSize` to the packet capacity minus 16, so that every DATA packet exactly fills a frame, and requires the manifest to fit the same capacity.

## 14. Security considerations

- No sender authentication. Anyone who can show a QR code to the camera can start a session. A password-protected session authenticates the content to holders of the password only.
- Unencrypted sessions are not tamper-proof. The digest travels in the same unauthenticated manifest as everything else. SHA-256 protects against accidental corruption and against decoder bugs, not against an active attacker who replaces the manifest.
- Password strength. The key is only as strong as the password. PBKDF2 slows guessing by the iteration count; the salt and iteration count are public. An observer who records the manifest can mount an offline guessing attack using the metadata tag as the oracle.
- Nonce discipline. Security of AES-GCM here depends entirely on a fresh random salt per session (section 9.2).
- Injection and denial of service. DATA packets are not individually authenticated. An attacker who injects a well-formed DATA packet for the active session with a wrong payload makes the block decode to wrong data; this is detected at the end (GCM tag or SHA-256) and the transfer fails, but it cannot be repaired within the session. A forged manifest seen first captures the receiver, which then treats the legitimate session as foreign.
- Resource exhaustion. Every length that drives an allocation is validated first (section 12 and ERROR_HANDLING.md). Decoder working memory is not proportional to `transferLength` alone: a Gaussian-elimination decoder needs on the order of `K*K/8` bytes of coefficient storage per block in addition to the symbol data, and a manifest can combine a very small `symbolSize` with a large `maxBlockSymbols` to create many large blocks within the transfer size limit. A receiver MUST bound this before adopting a manifest; the reference receiver does so with `maxDecoderBytes` (section 12).
- Unauthenticated extensions. Manifest extensions are outside the AES-GCM associated data, so even in an encrypted session they are protected only by the CRC. This is a known limitation of version 1; an extension that carries security-relevant information would need its own protection.
- Metadata leakage. Section 9.4 lists what remains visible in an encrypted session.
- Untrusted file names. The file name and MIME type are attacker-controlled. A receiver MUST sanitise the name before using it as a path (no directory components, no control or bidirectional-override characters, no reserved device names, no leading dots) and SHOULD treat an unusual MIME type as `application/octet-stream`.
- Decompression bombs are prevented by inflating to exactly `originalLength` bytes, which is itself limited (section 10).
- The CRC is not a MAC. It is trivially recomputable.

## 15. Relationship to RaptorQ and other standards

POTP is not RaptorQ. Transport 1 is a dense random linear fountain code over GF(2) and transport 2 is an LT code with a robust-soliton-shaped degree distribution; neither uses the precoding, the symbol generation, the tuple generator or the object transmission information of RFC 6330, and POTP makes no claim of conformance to RFC 6330 or to RFC 5053. The terms "source block", "symbol" and "ESI" are borrowed for familiarity only. POTP packets cannot be decoded by a RaptorQ implementation and vice versa.

## 16. Test vectors

`test-vectors/vectors.json` contains reference values for every primitive in this document and complete packets for sequential, RLF, LT, encrypted and compressed sessions, plus packets that must be rejected. It is generated by `npm run vectors` (`scripts/gen-test-vectors.ts`). PACKET_FORMAT.md annotates several of the packets, and COMPATIBILITY.md describes how to use the vectors when writing a new implementation.

# `src/packages/web3/client/ethstorage/`: files kept in EthStorage, fetched and checked against Ethereum

**What lives here.** The reading of a `web3://` file that a FlatDirectory (ERC-5018) keeps in EthStorage's blob storage. Ethereum
holds only the file's size, its number of pieces and the first 24 bytes of the versioned hash (EIP-4844) of each piece; the bytes are
kept by EthStorage, whose server hands a piece out through a JSON-RPC `readChunk`. A piece is used only when the versioned hash of the
KZG commitment of its blob starts with the 24 bytes Ethereum holds for it, read at the block the mount fixed. A piece that is not that
one is a bad answer and none of it is returned.

| File | Job |
|---|---|
| `files.ts` | What Ethereum says about a file (mode, size, pieces, hashes) through the client's pinned `Reader`; the pieces in order, a few at once, each checked; the `EthStorage` interface a page hands the client |
| `pieces.ts` | One piece asked of the server through an injected `fetch`: bounded in bytes and time, the server's own words kept plain and cut |
| `commit.ts` | The versioned hash of a commitment and the comparison with the held hash |
| `blob.ts` | The blob EthStorage packs a piece into: 1024 rounds of 127 bytes under a four-byte header, at most 130044 bytes a piece |
| `kzg-commit.ts` | The KZG commitment of a blob over the mainnet trusted setup. The one file that imports the library and the setup |
| `checker.ts`, `worker-answer.ts` | The pool of workers a piece's hash is made in, off the page's thread, and what one worker answers to one message |
| `ethstorage.ts` | The `EthStorage` a page hands the client, from a switch, a `fetch` and a way to start a worker |
| `limits.ts`, `errors.ts` | Every bound; the closed list of five codes |

**Not tied to Electron.** Durable. Functions over a `fetch`, a `Reader` and a way to start a worker, all handed in.

**What it depends on.** `@noble/hashes` (SHA-256), `micro-eth-signer` (the KZG commitment, MIT) and `@paulmillr/trusted-setups` (the
mainnet setup as a script, MIT), both by the author of `@noble/curves`, pure JavaScript. A commitment takes about half a second for
one 128 KiB blob, which is why it runs in a worker and why `kzg-commit.ts` is loaded only by the worker's script.

**What it must never import.** `electron`, `src/main/`, any `node:*` module (the specs may), and a `fetch` of its own: the request goes
out through the `fetch` the page hands in.

## Design notes

**Nothing unchecked is served.** `readBlobFile` returns a file only after every piece passed `checkHash` and the joined length is the
size Ethereum reports. The first piece that fails ends the file: the others in flight are aborted, and a mismatch, a short or long
piece and a hash the directory did not give are each their own error.

**A file is held to the size Ethereum gives, as its pieces arrive.** The directory chooses its own size, number of pieces and hashes, so the bounds
cannot be read off what it says alone: `readBlobFile` adds the pieces up as they arrive and the one that takes the total past the size ends the file
(the pieces in flight are aborted), and a size its pieces cannot hold (more than the pieces times `MAX_PIECE_BYTES`) is refused before any hash or piece is
asked for. What one read fetches and holds is therefore the size, at most `fileBytes` (16 MiB), and the `chunksAtOnce` pieces in flight; the bounds of the
mount's parked works and kept answers rest on that. A name past `nameBytes` (only a `defaultFile` can pass it) is refused before any call carries it, since
it goes out with every piece. The checker waits for at most `queued` pieces in all, the most honest reads of a row ask at once with room to spare, and
refuses the rest as busy: a page cannot keep other tabs' pieces behind a queue of its own. No share is made between pages, because a profile space holds at
most four calls upstream, so one page cannot hold more than a quarter of it.

**The switch is the package's own, and a file is read only while it is on.** It is the setting `ethstorage`, off by default and set by no page of the package yet (`../../integration/README.md`). `EthStorage.enabled` is read at each file. Off, the file
answers `ethstorage-off` with what Ethereum says about it and no request goes to any server. The server learns which pieces of which
directory are read, and from the person's route: that is the cost of turning it on.

**The server's words are never the browser's.** An error answer is read to a bound, stripped of control and formatting characters and
cut, and kept in the error's facts; what a person is shown is the fixed words of `../words.ts`.

**The check runs in workers.** A commitment is about half a second of one core, so the pool starts a worker when a piece is first
asked about, runs a few at once and ends them after a while with nothing to do. A worker that fails to start or breaks is the check
being unavailable for the pieces it held, never a mismatch.

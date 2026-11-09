# `src/protocols/ethfs/`: EthFS files, read and written as pure code, and the protocol that loads one

**What lives here.** Two parts. A library for the files kept in EthFS's `FileStore` contract (`0xFe14...0FB`, the same
address on every chain that has it; see [`file-store.ts`](file-store.ts)): it reads a file, holds every byte against the
address that names it, and plans the transactions that store one. It has no network of its own: the reads come in
through an [`EthfsReader`](reader.ts), the three reads of ETH_NET_0_1 (`call`, `getCode`, `getStorageAt`), and a plan
comes out as transactions whose `signable` part is an element of the argument of `ETH_0_1.signTransactions`. Nothing in the library signs or sends.

On top of it, the EthFS protocol ([`protocol.ts`](protocol.ts)): its descriptor, the `eth` scheme and its resolver, and the
`DataGatherer` ([`../resolution/`](../resolution/)) that loads a record naming a File, a `.eth` name's included, through the
Ethereum nodes the person chose. A File is a one-file site: `eth://0x<pointer>` is the page, and no other path is in it.

| File | What it does |
|---|---|
| [`read.ts`](read.ts) | `readEthfsFile`: filename (or pointer) to the File to every chunk, in parallel up to a bound, to the stored text |
| [`lookup.ts`](lookup.ts) | `lookupPointer`: a filename to its File's pointer, by `files(filename)` or by the mapping's storage slot |
| [`file.ts`](file.ts), [`pointer.ts`](pointer.ts), [`verify.ts`](verify.ts) | The File struct, a pointer as a CREATE2 address, and what is checked before a byte is used |
| [`encoding.ts`](encoding.ts) | base64, a bounded gunzip, and `encodeUpload`, the form the ethfs.xyz uploader writes |
| [`write.ts`](write.ts), [`gas.ts`](gas.ts), [`filename.ts`](filename.ts) | `planWrite`: ordered unsigned transactions, a gas figure for each, and the filename rules |
| [`folder.ts`](folder.ts) | `planFolder`: the plans of a folder's files and of the `.ethfs-folder.json` each folder keeps, as one ordered series that deploys a shared chunk once |
| [`reader.ts`](reader.ts) | `EthfsReader`, and `cachedReader`, which asks the node for the code at an address once however many files name it |
| [`eth-url.ts`](eth-url.ts) | `eth://0x<pointer>`, the address of a file |
| [`limits.ts`](limits.ts) | Every bound: file size, slices, concurrency, inflated size, transaction data |
| [`protocol.ts`](protocol.ts), [`descriptor.ts`](descriptor.ts) | The protocol: the `eth` scheme, the address resolver and the one built-in source, the `ethfs` row of the load order |
| [`address-resolver.ts`](address-resolver.ts) | `eth://0x<pointer>` as the one record that names the File; any other spelling is refused with the form to write |
| [`gatherer.ts`](gatherer.ts) | `mount`: the nodes in the person's order, one block per node, `readEthfsFile` at that block, the file; a node that withholds passes the read on, one that lies is skipped, one that proves its answers ends it |
| [`lines.ts`](lines.ts) | What a watched load says: the node asked, the chunks read of how many, then checked; `nodeNamed`, `NodeReading` and `servedLine` |
| [`node-reader.ts`](node-reader.ts) | An Ethereum node (an EIP-1193 provider) as an `EthfsReader`, and the block tag every read of one file is pinned to |
| [`stored.ts`](stored.ts) | What the stored text of a File is once read the way the web uploader writes it, and the media type of a file that has no name |

**Not tied to Electron.** Durable. It is pure functions over an injected reader.

**What it depends on.** `viem` (ABI coding, keccak-256, the CREATE2 address) and `pako` (gzip); for the protocol,
[`../resolution/`](../resolution/) (records, the walk's timing, the HTML sniff) and [`../protocol.ts`](../protocol.ts).

**What it must never import.** `electron`, `src/main/`, `src/loader/`, `src/broker/`, any `node:*` module, another
protocol's folder, and anything that reaches a network. The Ethereum nodes come in as a function
([`EthfsNodes`](node-reader.ts)), which the verifier host gives from the person's selection; with no node, a mount fails
as `unavailable` and nothing is asked. Tests read their vectors from [`tests/vectors/`](tests/vectors/).

**Owner stream.** `ens-ipfs`.

## Design notes

**A pointer commits to its bytes, so only a filename needs a node's word.** Every data contract is deployed through
the Safe Singleton Factory (`0x914d...43d7`) with the salt `bytes32("EthFS")` and a fixed constructor, so its address
is `CREATE2(factory, salt, keccak256(0x61 <len+1> 80 60 0a 3d 39 3d f3 00 ++ content))` and its code is a STOP byte
then the content. [`verify.ts`](verify.ts) recomputes that address for the File and for every chunk. The pointer used is the factory's, never the
`deployer` the store reports, which a node could change. What a node can still choose is which pointer a filename
maps to: that is the one step `lookupPointer` leaves to the caller's trust (a proven read of `files(filename)`, or of the
storage slot, makes it proven).

| Slice | Result |
|---|---|
| Starts at 1 and ends at the contract's code size, and the bytes recompute the pointer | `verified` |
| The same shape, and the bytes do not recompute the pointer | refused as `mismatch`: a node lied, or the contract is not one EthFS made |
| Any other range of a contract (a File made by `createFileFromSlices`), or a chunk a node padded or cut | `unverifiable`: refused unless the caller passes `allowUnverifiable`, and then its bytes are the node's word |
| Ends past the code | refused as `out-of-bounds`; the contract's own `read` reverts the same way |

A File whose `size` is not the sum of its slices, with an empty slice, with none, or with a layout other than
the one `abi.encode(File)` gives is refused before a chunk is fetched, as is one over `maxSlices` (254, the most a
File that fits one data contract can list) or `maxFileBytes`. A chunk listed twice is fetched once.

**`getStorageAt` works because `files` is the contract's only storage variable.** The pointer of `filename` is in
slot `keccak256(filename ++ 32 zero bytes)`; [`tests/vectors/`](tests/vectors/README.md) holds that word for real files.
A storage read runs no contract code and is what a light client proves most directly. The `readFile` call is not
used: it builds the whole text in the contract's memory, its cost grows with the square of the size, and a node's
gas and time caps refuse it for a file of a few MiB.

**What the stored text is wrapped in is the caller's to say.** The chain keeps text and nothing about it; the
web uploader writes base64, gzipped first for a filename ending in `.gz`, and records that only in the creation
event, which cannot be read with a proof. `decodeStored` takes a `StoredEncoding`, and `uploaderEncoding(filename)` gives
the uploader's. A file written another way is `RAW_ENCODING`. The chunks are joined before the base64 is
decoded, because the uploader cuts the base64 text every 24,575 characters and a cut can fall inside a group of four.
[`decodeBase64`](encoding.ts) accepts one spelling only (padding, no whitespace, zero padding bits), so a byte string has a
single stored form. [`gunzipBounded`](encoding.ts) uses the low-level zlib calls rather than `pako.inflate`, which
continues into a second gzip member and would hide trailing data; it stops as soon as the output passes its bound,
since a few KiB of gzip can inflate to gigabytes, and refuses a truncated member, a failed checksum and any byte after the member.

**A plan is the uploader's sequence, as data.** `planWrite` returns, in the order they must be sent, one
transaction per chunk that does not yet have code at its pointer (to the factory, `salt ++ creation code`), then
`createFileFromPointers(filename, pointers[, metadata])`. A chunk already on chain, a repeat inside the file and a
file already stored are free, because content addressing makes the writes identical. `filePointer` is known before
anything is sent, so the `eth://` address of a file is known to the publisher in advance. Filenames are one global
namespace where the first writer keeps a name for good: `planWrite` refuses a name that holds another File and
`inFolder` puts a person's files under a folder of their own. Metadata is emitted in the creation event and never stored.

**A folder keeps a manifest for each folder.** `<folder>/.ethfs-folder.json` is a file on EthFS holding
`{ "format": "ethfs-folder/1", "entries": [{ "name", "type": "file" | "folder", "pointer" }] }`, sorted by name; an entry of type
`folder` names the pointer of that folder's own manifest, so the tree reads back from the chain with no other record. A pointer commits
to its bytes, so every manifest address is known before anything is sent and the manifests are planned deepest first, each after the
files it lists. A file or a folder cannot be named as the manifest is, a name is at most 255 UTF-16 units and a folder lists at
most 256 entries: the site that reads the tree refuses a whole manifest at one that breaks these, so `planFolder` refuses them
first. It plans the files together through one [`cachedReader`](reader.ts) and refuses a plan of more than 256 transactions, the
most one series holds; the prefix is a name that is written once, so a folder uploaded again with other content is refused as
`taken` and one with the same content is free.

**Gas figures are models, and the margin is on the limit.** [`gas.ts`](gas.ts) adds up the cost of the call, the CREATE2,
the code deposit and the cold accounts, and [`tests/gas.test.ts`](tests/gas.test.ts) holds them within 3 percent of
`eth_estimateGas` on Ethereum for chunks of 1 to 24,575 bytes and Files of 1 to 250 slices. `gas` on a planned
transaction adds a tenth, because a transaction that runs out of gas still pays; the signer's own estimate is
what the account signs against. The creation event is charged at 8 gas a byte of filename and metadata beyond the calibration's
(a 21-byte filename, no metadata); that term is modelled, not measured against a node.

**`eth://0x<pointer>` names the File, not a filename.** A pointer cannot be taken by someone else before its owner writes
it and cannot change under the name. `parseEthUrl` reads that one form (any hexadecimal case, nothing after it) and
`formatEthUrl` writes the lower-case spelling; whoever needs a single spelling compares the two.

**One block per node.** A mount asks a node for its newest block first and pins every later read of the File to that block's
number, so the File struct, its chunks and their sizes are one state of the chain and a reorganisation cannot hand over half of
one file and half of another. A node that does not answer within its share of the mount's time passes the read to the next
node. Bytes are held against their address, so a node that sent bytes that are not the File's cannot make the load show them,
and the next node is still asked: only a node that proves its answers (the light client) is believed when it says the File
is not there (`not-found`) or that its bytes do not match (`unverifiable`), and that ends the read. A File made of part of
a contract's code has a part no address commits to: a node that proves its answers serves it, and an unproven node's answer
passes the read to the next. A File over a bound of the library ends the read whatever node reads it. An empty answer for
the File's own address looks the same from a File that does not exist and from a node that holds no state, which is why only
a proven node's counts.

**A watched load says which node it asks and how far the chunks have come.** A mount handed a report says "Asking Helios for the file", then
"Reading 12 chunks from Helios" (fraction 0), then "Helios: 1.2 KB, 3 of 12 chunks read" with the fraction done as each chunk arrives, and last
"Helios: 5.4 KB, 12 of 12 chunks checked" once `readEthfsFile` has held every one against its pointer. A node that passes the read on is
named once, in the line that asks the next ("Asking B for the file; A could not serve it"), and the next node's count starts from nothing.
The document's read is handed a report of its own and says the same last count once, because the file was read when the site was mounted.
The count follows [`PieceTally`](../resolution/piece-tally.ts)'s wording and pace. A node is named as its row is, by the name the person
gave it; a name that is a web address is said by its host alone, and not at all when that host is a number or a local name, so no line names a
path, a key or a private address. The counts come from the reads that go to the node, not from hooks in `readEthfsFile`: the Web3site that
carries a bundle of that file would otherwise have to be made again for a change only the loading screen reads.

**What the stored text is wrapped in is read from the text, because an address carries no filename.** A File named by
`eth://0x<pointer>` has no `.gz` or `.html` to read it by, so [`stored.ts`](stored.ts) takes the text as the web uploader writes it
when the whole text is base64 in its one spelling, gunzips the result when it begins as a gzip member, and otherwise takes the
text as the file's own bytes. A publisher who wants raw bytes that happen to be valid base64 stores something that is not.
The media type is `text/html` when the file starts like a page and is left unset otherwise. *Provisional*: this convention
covers the files the web uploader writes and the plain HTML files a person stores by hand; what would settle it is a
publishing tool of Orivon's own recording how a File is wrapped.

**Where a name carries the address.** A `.eth` name points at a File by a contenthash that starts with the bytes of `eth://`
followed by the text of the address, or by a `content.ethfs` text record that holds `eth://0x<pointer>`. Both are read
by the same decoders as the other records ([`../ens/`](../ens/)); the ENS app and the public gateways do not read either,
so a name that carries only this record opens in Orivon and nowhere else.

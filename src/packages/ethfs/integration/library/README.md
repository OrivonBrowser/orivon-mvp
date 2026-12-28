# `src/packages/ethfs/integration/library/`: EthFS files, read and written as pure code

**What lives here.** A library for the files kept in EthFS's `FileStore` contract (`0xFe14...0FB`, the same
address on every chain that has it; see [`file-store.ts`](file-store.ts)): it reads a file, holds every byte against the
address that names it, and plans the transactions that store one. It has no network of its own: the reads come in
through an [`EthfsReader`](reader.ts), the three reads of ETH_NET_0_1 (`call`, `getCode`, `getStorageAt`), and a plan
comes out as transactions whose destination, data and gas are the steps of the argument of `ETH_0_1.sendPlan`. Nothing in the library signs or sends.

The protocol that serves `eth://` with it, the load row it brings and the integration that stores files are the package [`../../`](../../): a File is a one-file
site there, `eth://0x<pointer>` is the page, and no other path is in it.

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
| [`stored.ts`](stored.ts) | What the stored text of a File is once read the way the web uploader writes it, and the media type of a file that has no name |

**Not tied to Electron.** Durable. It is pure functions over an injected reader.

**What it depends on.** `viem` (ABI coding, keccak-256, the CREATE2 address) and `pako` (gzip), and
[`../../../../protocols/resolution/`](../../../../protocols/resolution/) (the HTML sniff) and [`../../../../protocols/gateways/bounded.ts`](../../../../protocols/gateways/bounded.ts) (a bounded parallel map).

**What it must never import.** `electron`, `src/main/`, `src/loader/`, `src/broker/`, any `node:*` module, a
protocol's folder other than the two it depends on, and anything that reaches a network. The Ethereum reads come in as an
[`EthfsReader`](reader.ts), which the package that serves `eth://` makes over `ETH_NET_0_1_READONLY`. Tests read their vectors from [`tests/vectors/`](tests/vectors/).

**Owner stream.** `ens-ipfs`.

The reasons behind the choices here are in [`DESIGN.md`](DESIGN.md).

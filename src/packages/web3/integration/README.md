# `src/packages/web3/integration/`: the page of the web3:// integration that comes with the browser

**What lives here.** The source of the hidden page that answers `web3://` addresses (ERC-6860, Ethereum mainnet). It is a `protocol`
integration that comes with the browser: the build bundles the page into one script and makes the packet of it ([`../packet.ts`](../packet.ts)), with a manifest that declares
the integration like any site would, and the browser adds that packet at the first start of a profile and serves the page from the integration's own session
([`../main/`](../main/)). It runs exactly as an installed protocol's page does: it provides `PROTOCOL_0_1` for the scheme `web3`, reads
Ethereum only through `ETH_NET_0_1_READONLY` and names only through `NAMES_0_2_READONLY`, each as the call it is answering was handed that
code (`context.use`), and holds no privilege a third party's protocol lacks. The reading of an address is the pure client of [`../client/`](../client/); this folder puts
Ethereum and ENS under it.

| File | Job |
|---|---|
| `declaration.ts` | The integration's declaration, the package's name and card, the origin of its site, its row id and the manifest the packet carries. Read by the build and by the browser |
| `row.ts` | The three functions of `PROTOCOL_0_1`: `canonical`, `mount` and `read`, each given the Ethereum reads of its own call; the mounts the page holds under ids only it can read back; a failure that is the address's or the contract's as a page that says so |
| `chain.ts` | The client's `Web3Chain` over `ETH_NET_0_1_READONLY`: the block a mount fixes, a call and the code at an address, each at that block |
| `names.ts` | The one name lookup: the `web3` record of a name, from the name service of the namespace the host ends in, and for a `.eth` name with none, its address, through ENS's Universal Resolver |
| `ethstorage.ts`, `ethstorage-worker.ts` | The page's EthStorage: on while the integration holds EthStorage's server, asking it through the page's `fetch`; and the worker script that hashes each piece |
| `pages.ts`, `host.ts` | The one document and the script it loads, which hands `row.ts` to the browser |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `host.ts` is the only file that
touches `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declaration,
[`../../../integrations/reserved-origin.ts`](../../../integrations/reserved-origin.ts) for the name its origin is built from,
[`../client/`](../client/) for the client, [`../../../protocols/resolution/web3-target.ts`](../../../protocols/resolution/web3-target.ts) for the form of a `web3` record and
[`../../../protocols/resolution/offchain-words.ts`](../../../protocols/resolution/offchain-words.ts) for the words a name service refuses an offchain name in, and `@noble/hashes` (keccak-256)
bundled into the script. The worker script carries `micro-eth-signer` and the trusted setup. None is a native module.

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, `../../../trust/` or `../../../protocols/verifier-host/`, or a module that
reaches a network. The page script is bundled alone and a unit test (`../main/tests/packet.test.ts`) fails when it names a way out other than the one `fetch` of `ethstorage.ts` and the
one worker it starts; the worker script is bundled alone and the same test fails when it names any.

**Owner stream.** `ens-ipfs`.

## Design notes

**Each call reads through its own `use`.** `row.ts` makes the client of a call when the call arrives, over `context.use`, so the reads
a page load needs are filed under the call that asked and run on that call's deadline and depth. What survives between calls is the
mount (the contract, the block and the answers read at it), held under an id the page minted, and never a way to read: a later slice of a body
in chunks asks for its chunks through its own call, so none is filed as the integration's own. Work two reads share sends each request
through the `use` of the newest read that waits for it, and none while no read waits (it is parked for a grace period, so a retry continues it
under its own call), and a failure of it is forgotten, so the next read asks again.

**The row remembers a bounded amount, however many pages ask.** The answers of every mount share one byte budget (`LIMITS.keptBytes`, 64 MiB),
the least recently used going first (an answer in chunks first gives its bytes up and keeps a place for each chunk, so a slice that follows asks for one chunk), and the mounts themselves are `MAX_MOUNTS` ids, the one read longest ago going first. A mount that holds
nothing costs about 2 KiB, so the ids are a few MiB beside the budget. A mount whose bytes were dropped is read again when a page asks, never
refused; one whose id was dropped is refused as a mount this protocol never made.

**A failure of the address is a page; a failure of Ethereum is not.** A path the contract cannot be asked, a contract that reverts, an
answer that cannot be read, a content encoding a browser does not undo: each is a page with a status the browser lets through and the
words of `../client/words.ts`. Ethereum not answering (no node, a deadline, a call given up) is thrown, which the browser
reads as the integration being unable to answer now, so its page offers another try. A name whose record cannot be read is the first
kind: a record that is not what its type says, or a revert the Universal Resolver has no name for, would come back the same at the block the
mount fixed, so a mount of it is `refused` with words about the record, and not offered another try.

**The names step asks the name service, whoever it is.** `names.ts` calls `resolve` of `NAMES_0_2_READONLY`, the code a name service of any namespace
answers and the profile that cannot change a name's records. The call is keyed by the namespace of the name, which the browser routes to the
service the person has for it, so reading names under another name service takes no change here and no file spells `.eth` for a lookup. What the
step wants is the `web3` record: the owner's default when it is one, else the first record of that type. A contract on another chain keeps its
chain, so the client refuses it with words, where passing over it would fall back to the address of an `.eth` name and open a different contract.
`NAMES_0_2` has no address record, so the one fallback ERC-6821 names, a `.eth` name's address, is read from ENS's Universal Resolver through the
Ethereum code the integration already holds, with the local batch gateway named and the channel's `ccipRead` false. A name kept offchain is
refused with words that say so and followed nowhere: the browser asks the name service for a protocol integration's lookup with no offchain
gateway, as it does for an AI agent's, since the name is whatever an address wrote. A name service that has no answer for a namespace and one
that cannot be reached are the same to the router, so both read as "no name service could read this name just now", which the page offers to try again.
The name is read as the service answers now, and not at the block the mount fixed: only the address fallback is read at that block.

**Safe block, else latest.** A mount fixes the newest block the node calls safe, so a reorganisation does not take back what a page
showed; a node with no such block gives the latest. The identity of the mount names that block.

**EthStorage is on while the integration holds EthStorage's server, and that is nothing the page decides.** `ethstorage.ts` reads `surface.net.servers`,
which the browser hands a page integration only when it holds a server its declaration names, and which names the servers held, so a copy of this bundle installed from a site and
this row differ exactly where their records differ. Another server in the declaration would not turn EthStorage on. The declaration names EthStorage's server as an optional need (`net` in `declaration.ts`),
which the person turns on in Settings, on the page of the row, under What it may do. Without the network the page has no way to ask EthStorage's
server, and a file kept there answers that EthStorage files are turned off and where to turn them on (`../client/words.ts`). The page keeps no
setting of its own.

**The worker is a file of the bundle, so it is pinned with it.** The hidden page starts `ethstorage-worker.js` from its own origin like
any file of the bundle, and nothing else starts a worker. The KZG library and the 800 KB trusted setup live in that file alone, so a
page that opens no EthStorage file never loads them.

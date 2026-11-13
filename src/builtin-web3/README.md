# `src/builtin-web3/`: the page of the web3:// integration that comes with the browser

**What lives here.** The source of the hidden page that answers `web3://` addresses (ERC-6860, Ethereum mainnet). It is a `protocol`
integration that comes with the browser: the browser bundles the page into one script, puts it in a bundle with a manifest that declares
the integration like any site would, pins it when the browser is built, and serves it from the integration's own session
(`../main/builtin-web3/`). It runs exactly as an installed protocol's page does: it provides `PROTOCOL_0_1` for the scheme `web3`, reads
Ethereum only through `ETH_NET_0_1_READONLY` as the call it is answering was handed that code (`context.use`), and holds no privilege a
third party's protocol lacks. The reading of an address is the pure client of [`../protocols/web3/`](../protocols/web3/); this folder puts
Ethereum and ENS under it.

| File | Job |
|---|---|
| `declaration.ts` | The integration's declaration, its origin, its row id and the manifest the bundle carries. Read by the build and by the browser |
| `row.ts` | The three functions of `PROTOCOL_0_1`: `canonical`, `mount` and `read`, each given the Ethereum reads of its own call; the mounts the page holds under ids only it can read back; a failure that is the address's or the contract's as a page that says so |
| `chain.ts` | The client's `Web3Chain` over `ETH_NET_0_1_READONLY`: the block a mount fixes, a call and the code at an address, each at that block |
| `names.ts` | The one name lookup, keyed by the namespace a host ends in: a `.eth` name's `contentcontract` text record, else its address, through ENS's Universal Resolver |
| `ethstorage.ts`, `ethstorage-worker.ts` | The page's EthStorage: on while the integration holds the network, asking EthStorage's server through the page's `fetch`; and the worker script that hashes each piece |
| `pages.ts`, `host.ts` | The one document and the script it loads, which hands `row.ts` to the browser |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `host.ts` is the only file that
touches `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../contracts/`](../contracts/) for the types of the host surface and of the declaration,
[`../integrations/reserved-origin.ts`](../integrations/reserved-origin.ts) for the name its origin is built from,
[`../protocols/web3/`](../protocols/web3/) for the client, and `@noble/hashes` (keccak-256) bundled into the script. The worker script carries
`micro-eth-signer` and the trusted setup. None is a native module.

**What it must never import.** `electron`, anything under `../main/`, `../trust/` or `../protocols/verifier-host/`, or a module that
reaches a network. The page script is bundled alone and a test fails the build when it names a way out other than the one `fetch` of `ethstorage.ts` and the
one worker it starts; the worker script is bundled alone and a test fails the build when it names any.

**Owner stream.** `ens-ipfs`.

## Design notes

**Each call reads through its own `use`.** `row.ts` makes the client of a call when the call arrives, over `context.use`, so the reads
a page load needs are filed under the call that asked and run on that call's deadline and depth. What survives between calls is the
mount (the contract, the block and the answers read at it), held under an id the page minted. Work two reads share runs under the first
reader's `use`, and a failure of it is forgotten, so the next read asks again.

**A failure of the address is a page; a failure of Ethereum is not.** A path the contract cannot be asked, a contract that reverts, an
answer that cannot be read, a content encoding a browser does not undo: each is a page with a status the browser lets through and the
words of `../protocols/web3/words.ts`. Ethereum not answering (no node, a deadline, a call given up) is thrown, which the browser
reads as the integration being unable to answer now, so its page offers another try.

**The names step is one function keyed by the namespace.** `names.ts` holds a table from the label a host ends in to the reader of
that namespace, so reading names under another name service is one entry, and no other file spells `.eth`. `NAMES_0_1` is not used:
it answers neither the `contentcontract` text record nor the address record, so ENS's Universal Resolver is called through the
Ethereum code the integration already holds. The call is made with the local batch gateway named and the channel's `ccipRead` false,
so a name kept offchain reverts with its lookup, which is refused with words that say so and followed nowhere.

**Safe block, else latest.** A mount fixes the newest block the node calls safe, so a reorganisation does not take back what a page
showed; a node with no such block gives the latest. The identity of the mount names that block.

**EthStorage is on while the integration holds the network, and that is nothing the page decides.** `ethstorage.ts` reads `surface.net`,
which the browser hands a page integration only when its type reaches the network and it holds that reach, so a copy of this bundle
installed from a site and this row differ exactly where their grants differ. Without the network the page has no way to ask EthStorage's
server, and a file kept there answers that EthStorage files are turned off. The page keeps no setting of its own: the person has no place to
change one, because Settings draws a switch only for the grants an integration declares as optional and the hidden page has no panel.

**The worker is a file of the bundle, so it is pinned with it.** The hidden page starts `ethstorage-worker.js` from its own origin like
any file of the bundle, and nothing else starts a worker. The KZG library and the 800 KB trusted setup live in that file alone, so a
page that opens no EthStorage file never loads them.

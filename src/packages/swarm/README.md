# `src/packages/swarm/`: the Swarm package

**What it is.** A built-in package, `orivon.swarm`, and not core ([`../README.md`](../README.md) says what that means). It holds what the page
`orivon://integrations/GUI/orivon.swarm` asks of the browser: the node's wallet, the purchase of storage, the batches, the uploads under way and the Swarm node of the person's own.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `main/index.ts` | The door: `registerSwarmPackage` gives the internal domains the page asks and tells the page when the storage changed | Yes, through the question a purchase is asked in |
| `main/swarm-storage-domain.ts` | What the page may ask of the storage: view, read, start, quote and buy, and the question that stands before a payment | Yes, through that question |
| `main/own-node-domain.ts` | What the page may ask of the node the person named: view, check, choose and forget | No |
| `main/node-follows-row.ts` | Keeps the node's rows as the person's Swarm row says: Off while that row is Off or not there, and only the rows it switched Off go back when the row is on again | Yes, through the registry service |
| `main/held-node-rows.ts` | The rows that follower switched Off, kept in the profile's folder so a restart tells its Off from the person's | Only through the folder |
| `renderer/index.ts` | The door: the page's module, the storage section and the parts that load it | No: DOM code over the bridge |
| `listing.ts` | The packet's `PacketListing`, apart from the door so the build's list of packets reads it in plain Node | No |
| `integration/` | The Swarm node's declaration, its hidden page and what the page runs: the node over the page's sockets and files, its chain, its lifecycle | No: plain TypeScript for a Chromium page |
| `main/move/` | An earlier version's node folder (keystore, stamp counters, chequebook) and key password, lent to the node's page while they are there and removed only after the page opened the key ([`previous-node.ts`](main/move/previous-node.ts)) | Only `install-move.ts` |
| `node/` | What makes the node run: its YAML and arguments, data directory, peer readiness, chain import, the key password's sealing (`secret.ts`) and the keystore (`keystore.ts`) and the page's half of the move (`import-offered.ts`) | No |
| `reader/` | The reader of `bzz://` and of the node's `get`: the verifying gatherer over the node at its loopback port (`row.ts`), the newest index seen of each feed in each space, in the page's `localStorage` (`feed-indexes.ts`) and the chunks and feed updates it verified, in the page's IndexedDB for each space the browser hands a call (`kept-chunks.ts`) | No: plain TypeScript for a Chromium page |
| `packet.ts` | The package as the build reads it, to make the site a browser can pre-install: the page, its script and the node's pinned files | No |

**The node's page.** `integration/` runs the Swarm node in a hidden page of this package, declared as any network node a site offers declares itself (`declaration.ts`: a `page` node that runs on this computer, in
the background, asking for public hosts, its two loopback ports, datagrams for its resolver, 300 sockets and `GNOSIS_NET_0_1`). `node-page.ts` is one run: it writes the node's YAML to the page's files (`page-fs.ts` over `page-store.ts`,
which keeps nothing of the node's key past the run), loads the node's pinned component from bytes it checked (`checked-bytes.ts`, `../../protocols/local-node/component-source.ts`) and runs it on the Node shim's WASI host over
`orivonIntegration.net` (`page-net.ts`: the node's own limits and its resolver-only datagram rule, over what the grants allow). Its one import of the browser, the chain, is answered by `chain-use.ts`, which asks the package's own grant of
`GNOSIS_NET_0_1` behind the same broadcast gate; `lifecycle.ts` starts the node at the first call and stops it after ten minutes with nothing asking. The node runs only while the person's Swarm row is not Off: its rows follow that row (`main/node-follows-row.ts`), so no page starts and no call of its code is answered for a person who switched Swarm off, and the log says why each time the rows are switched. A node row the person switched Off in Integrations is never switched On by it. The packet (`packet.ts`, `listing.ts`'s `SWARM_PACKET`) is built by
the build's packet bundler and is listed in `../preinstalled.ts` after the IPFS packet and before web3, so a build installs it with the `secrets` grant its declaration lists. The node's key
is a keystore in the page's files whose password the principal's `secrets` seals (`node/secret.ts`, `node/keystore.ts`); where nothing seals it, as in a private session, the password and the key live for the run only.
**Moving an earlier node in.** A profile of the released version holds the node's folder and its key password in the system's secret store. While those files are there, the browser lends them to the node's page
(`../../main/integration-host/host-offer.ts` is the door), the keystore and the state files only, with the password sealed for the page's principal; the page copies them into its storage, opens the keystore with the
password, and tells the browser, which then removes the earlier files. What the node rebuilds (chunk cache, upload jobs, peer list) is left out, and a key left in plain hex becomes a keystore on the way. The page does not
start the node while the door answers "not ready" (the browser cannot seal yet; the page asks again, `../../integrations/offer-wait.ts`), so the node never makes a wallet of its own on the empty storage. The node starts only when the earlier node was carried in or there is none: a carry the page could not finish (the offer unreadable, a copy error, the browser not told) leaves the node down, with the
condition "The earlier node could not be carried" and a closed reason, the earlier files where they are, and nothing recorded, so the next start asks again and a failure that was transient heals by itself. A move the browser itself refuses (the keystore does not open with the password, no key is found, the secret cannot be sealed) is recorded and keeps every earlier file, and the door answers "failed" with the reason's code, never "none": the node stays down with that code as the reason on the report and on the wallet section, and each later start looks again, so it starts once what refused is gone.
Core reads the node at the loopback port the installed declaration lists (`../../main/verifier/page-node.ts`), with no branch on Swarm. The page does not yet answer a purchase or draw the node's wallet.

**What is still in core, and why.** The storage itself (the wallet, the node's quote, the batches: `../../main/verifier/swarm-storage.ts`) and the own node's service (`../../main/swarm-publish/own-node/`)
stay where they are. Publishing a site to Swarm builds and calls the own node on every upload, reads its words and its read-back, and counts its outcomes in its own report, so those files are part of the
Swarm protocol code that is core's in this build, not of the page.

**What the reader keeps.** A chunk is written to the page's IndexedDB (`swarm-kept`) only after the reader checked it against its address, under the stamp of the space the call serves, so no space reads another's rows; it is hashed against its address again whenever it is read back, and a row that fails is deleted. The update a feed was last followed to is kept the same way and checked again by `followKept`, never below the newest index seen in that space, kept in the page's `localStorage` under the space's stamp (a feed is never read older than that space followed it), so a visited address or feed opens again with a node that answers nothing. At most 65,536 chunks (256 MiB of the largest) and 4,096 updates are kept, the oldest written going first. The browser's retirement of a space, and the clear of cached data (which retires every space ever handed), delete a space's rows, queued ones included, and the indexes it saw; a private session runs its pages in a profile of its own that goes with the session, so nothing is kept past it.

**What it may import.** Core's generic machinery and, while they are core's, the two places above. **What it must never import.** Another package. **What core must never import** of it: anything but
`main/index.ts` and `renderer/index.ts`.

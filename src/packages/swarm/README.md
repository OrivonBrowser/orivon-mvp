# `src/packages/swarm/`: the Swarm package

**What it is.** A built-in package, `orivon.swarm`, and not core ([`../README.md`](../README.md) says what that means). It holds what the page
`orivon://integrations/GUI/orivon.swarm` asks of the browser: the node's wallet, the purchase of storage, the batches, the uploads under way and the Swarm node of the person's own.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `main/index.ts` | The door: `registerSwarmPackage` gives the internal domains the page asks and tells the page when the storage changed | Yes, through the question a purchase is asked in |
| `main/swarm-storage-domain.ts` | What the page may ask of the storage: view, read, start, quote and buy, and the question that stands before a payment | Yes, through that question |
| `main/own-node-domain.ts` | What the page may ask of the node the person named: view, check, choose and forget | No |
| `renderer/index.ts` | The door: the page's module, the storage section and the parts that load it | No: DOM code over the bridge |
| `integration/` | The Swarm node's declaration, its hidden page and what the page runs: the node over the page's sockets and files, its chain, its lifecycle | No: plain TypeScript for a Chromium page |
| `packet.ts` | The package as the build reads it, to make the site a browser can pre-install: the page, its script and the node's pinned files | No |

**The node's page.** `integration/` runs the Swarm node in a hidden page of this package, declared as any network node a site offers declares itself (`declaration.ts`: a `page` node that runs on this computer, in
the background, asking for public hosts, its two loopback ports, datagrams for its resolver, 300 sockets and `GNOSIS_NET_0_1`). `node-page.ts` is one run: it writes the node's YAML to the page's files (`page-fs.ts` over `page-store.ts`,
which keeps nothing of the node's key past the run), loads the node's pinned component from bytes it checked (`checked-bytes.ts`, `../../protocols/local-node/component-source.ts`) and runs it on the Node shim's WASI host over
`orivonIntegration.net` (`page-net.ts`: the node's own limits and its resolver-only datagram rule, over what the grants allow). Its one import of the browser, the chain, is answered by `chain-use.ts`, which asks the package's own grant of
`GNOSIS_NET_0_1` behind the same broadcast gate; `lifecycle.ts` starts the node at the first call and stops it after ten minutes with nothing asking. The packet (`packet.ts`, `integration/listing.ts`'s `SWARM_PACKET`) is built by
the build's packet bundler and is on no build's list yet. Nothing yet keeps the node's key across runs, answers a read through the page, or draws the node's wallet there.

**What is still in core, and why.** The storage itself (the wallet, the node's quote, the batches: `../../main/verifier/swarm-storage.ts`) and the own node's service (`../../main/swarm-publish/own-node/`)
stay where they are. Publishing a site to Swarm builds and calls the own node on every upload, reads its words and its read-back, and counts its outcomes in its own report, so those files are part of the
Swarm protocol code that is core's in this build, not of the page.

**What it may import.** Core's generic machinery and, while they are core's, the two places above. **What it must never import.** Another package. **What core must never import** of it: anything but
`main/index.ts` and `renderer/index.ts`.

# `src/packages/swarm/`: the Swarm package

**What it is.** A built-in package, `orivon.swarm`, and not core ([`../README.md`](../README.md) says what that means). It holds what the page
`orivon://integrations/GUI/orivon.swarm` asks of the browser: the node's wallet, the purchase of storage, the batches, the uploads under way and the Swarm node of the person's own.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `main/index.ts` | The door: `registerSwarmPackage` gives the internal domains the page asks and tells the page when the storage changed | Yes, through the question a purchase is asked in |
| `main/swarm-storage-domain.ts` | What the page may ask of the storage: view, read, start, quote and buy, and the question that stands before a payment | Yes, through that question |
| `main/own-node-domain.ts` | What the page may ask of the node the person named: view, check, choose and forget | No |
| `renderer/index.ts` | The door: the page's module, the storage section and the parts that load it | No: DOM code over the bridge |

**What is still in core, and why.** The storage itself (the wallet, the node's quote, the batches: `../../main/verifier/swarm-storage.ts`) and the own node's service (`../../main/swarm-publish/own-node/`)
stay where they are. Publishing a site to Swarm builds and calls the own node on every upload, reads its words and its read-back, and counts its outcomes in its own report, so those files are part of the
Swarm protocol code that is core's in this build, not of the page.

**What it may import.** Core's generic machinery and, while they are core's, the two places above. **What it must never import.** Another package. **What core must never import** of it: anything but
`main/index.ts` and `renderer/index.ts`.

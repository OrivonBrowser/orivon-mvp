# `src/main/announce/`: what the browser keeps of publishing

**What lives here.** The IPFS node's page answers the `publish` and `address` groups of `IPFS_0_2` and `IPFS_0_3` ([`../../packages/ipfs/node/`](../../packages/ipfs/node/README.md)): it announces a folder a site kept, makes
and lists its keys, keeps the names it puts again, and holds the node running while it announces or names something, all under the id the browser hands each call. The person's yes to such a call is the gate's
(`../standards/confirm-each-call/`), and the check of what is published is the answering integration's own. What is left here is the browser's part: the book of the yes answers the gate asks and the reading the report
states the way to be reached from.

| File | What it is |
|---|---|
| `yes-book.ts` | The yes answers kept per (caller, content id, network); `clear()` forgets them all |
| `install-publishing.ts` | Builds the book and the reader the report states the way to be reached from, and forgets the yes answers when cached data is cleared |
| `node-settings-hook.ts` | The settings the person made on the package's page, as core reads them: the package fills it |
| `node-reach-hook.ts` | What the node's page said of its reach: the package fills it |
| `pin-port.ts`, `release-hook.ts` | The pinning service as core asks of it (types), and the hook a Delete calls to let go; the IPFS package fills both |

## The yes book

A yes is for one caller, one content id and one network (`ipfs`, `swarm`, `swarm-own`, or a standard's group), lasts for the run, and is forgotten when the caller stops announcing the folder, when a Delete retires the site's
partitions and when cached data is cleared. The gate keeps it; so does the Swarm publisher beside it.

## What clearing cached data reaches

Clearing cached files deletes the node's pins and the roots announced for them, so a site published from this computer is offline until it is published again. The keys and the node's identity are kept. What is forgotten
with the cache is what was answered about it: the yes answers and the scan's answers kept for a content id. `install-publishing.ts` learns of the clear through `ForgetNotices`, a structural type the process hands in, so
this directory imports nothing from the verifier.

## The report

`orivon://report` states whether a relay is set and the way to reach this computer (the port switch, where the router stands, how the node was started). Counts and fixed words only: a content id, a key, a name and the
relay's address are not in the report or the log. What the node's page counted of its calls, whether the sites are reached and why not, what the node holds and how many names are kept is the IPFS package's section
(`packages.ipfs`). [`../diagnostics/publishing-hook.ts`](../diagnostics/publishing-hook.ts) is how the report reads the reader this directory fills.

**Tied to Electron?** No. It takes what the process hands in.

**What it depends on.** `pin-port.ts` (the service's types), [`../publish-scan/`](../publish-scan/) (the scan answers a clear forgets), [`../diagnostics/`](../diagnostics/) (the report's readings).

**What it must never import.** `electron`; the verifier subsystem (what it needs is handed in); anything that opens a connection of its own.

**Owner stream.** `broker`.

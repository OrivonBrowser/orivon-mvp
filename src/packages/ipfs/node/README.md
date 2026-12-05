# `src/packages/ipfs/node/`: the IPFS node in the package's own page

**What lives here.** The hidden page that runs Orivon's IPFS node, as a `network-node` integration of this package: the node's declaration ([`declaration.ts`](declaration.ts)), the page ([`page.ts`](page.ts)),
when the component runs ([`lifecycle.ts`](lifecycle.ts)), how it is started ([`start.ts`](start.ts)) and the files it is given ([`storage/`](storage/), [`packed.ts`](packed.ts), [`secret.ts`](secret.ts)).
The node is the build `resources/ipfs-node/ipfs-node.json` pins, and its arguments come from
[`../../../protocols/ipfs-node/`](../../../protocols/ipfs-node/). The package's packet is listed in [`../../preinstalled.ts`](../../preinstalled.ts), so every profile adds it, and the page answers no code yet.

**How it runs.** The page runs the component with the WASI host of `@orivon/shim` on its own thread: a socket or file wait suspends through JSPI, so no Worker runs the node. Its sockets are the browser's
(`orivonIntegration.net`), under the grants the declaration asks for: connect to any public address, listen on the one loopback API port ([`NODE_API_PORT`](declaration.ts)), 300 sockets. The limits the
utility process puts on the node (sockets, listeners, accepted connections, answers per lookup) are held by [`limitNet`](../../../protocols/local-node/node-net-policy.ts); the address rules are the
broker's, since a grant of `*` means public addresses only. Its files are the origin's private file system, in a Worker that holds them with synchronous access handles (`storage/`), because a database
that writes in pages cannot go through a file stream. The glue and the core modules are served by the bundle and checked against the pins before they run ([`packed.ts`](packed.ts)).

**When it runs.** The page holds the API port from its start and runs the component at the first connection it accepts, handing it that connection; after ten minutes with none open the
component is stopped and its sockets closed, and the next connection starts it again. A component that ends by itself is not started again for five seconds. A port another program holds leaves the node
off with its reason as the integration's condition.

**At a clear of cached data.** The browser tells the page every space is retired (`onForget` with `cleared`). The page stops the node, deletes its block and pin store and what SQLite keeps beside it ([`clear-store.ts`](clear-store.ts)), leaves the keys file, and only then does the browser stop owing the clear; a node that was running starts again on the empty store. A Delete of one site is the page's list of spaces ([`forget.ts`](forget.ts), [`kept-spaces.ts`](kept-spaces.ts)): the pins of the spaces it names are let go of.

**What the page answers for is on the disk.** The list of spaces it keeps in and the list of retired spaces still to be let go of are in the page's IndexedDB, written with a strict commit ([`durable-list.ts`](durable-list.ts)): a keep is asked of the node, and the browser is told a retirement was received, only once the list is committed, because the page's `localStorage` commits after `setItem` returns and a quit between the two would lose the list. A list that cannot be read is neither written over nor taken for an empty one: keeps are refused and a retirement is not acknowledged until it can be.

**What it must never import.** `main/` of this package, another package, or `electron`. It takes core's node library ([`../../../protocols/local-node/`](../../../protocols/local-node/)) and the node's
arguments ([`../../../protocols/ipfs-node/`](../../../protocols/ipfs-node/)); core takes nothing of this folder.

**Tied to Electron?** No: the files here are the page's own code, durable DOM and Worker code over the contract.

**Moving an earlier node in.** At a start, before the component runs, the page asks the browser for an offer ([`import-offered.ts`](import-offered.ts)): an earlier version's repository files and the key's secret sealed for this page's principal. It copies the files into its storage, keeps the sealed secret where `secret.ts` reads it, and tells the browser what it holds; storage that holds the node's own files is never written over, and a copy that does not finish leaves nothing. While the browser has an earlier node it cannot lend yet (it cannot seal the secret before its broker is published) it answers "not ready", and the page ([`import-when-ready.ts`](import-when-ready.ts)) asks again, with a pause that grows to 15 seconds, for as long as it runs: the node starts on the storage only when the import has an answer that leaves no earlier node owed (carried, or none), never beside an earlier node that is coming. A carry that failed (the copy did not finish, the browser could not be told, the storage held something else) leaves the node down and the port unheld, with the condition "The earlier node could not be carried" and a closed reason: a node started over the empty storage would make an identity of its own and orphan the earlier one's pins. A failed copy leaves the storage empty, folders included, and the browser records nothing, so the next start asks again. A move the browser itself refuses (the secret store is locked, the key cannot be sealed) is recorded, keeps every earlier file, and is answered "failed" with a closed code (409), never "none": the page leaves the node down with that code as the reason, and each later start looks again, so the node starts only once what refused is gone. The page's condition and the report both say it waits.

**Not here yet.** The `secrets` the page asks for are read from `orivonIntegration.secrets` when the host has the member; with none, the node's keys live in memory for the run, as an unsealed start's do.
The provided groups, the settings and the publishing options belong to the lanes that switch the browser to this node.

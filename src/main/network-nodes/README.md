# `src/main/network-nodes/`: the network nodes the main process runs under their own names

**What lives here.** Orivon's built-in network nodes that are not a process of their own: a node that works in the main process. [`builtins.ts`](builtins.ts) is the list, `NETWORK_NODES`, one entry per node: its row of the
registry, the provider that answers for the row, and Orivon's own integration level for it. A node adds one entry. The Bitcoin node, the prices node, the THORChain node and the Boltz node are not here: they are integrations
the browser ships or adds at a profile's first start, run in the integration host like an installed network node ([`../../packages/nodes/`](../../packages/nodes/), [`../../packages/thorchain/`](../../packages/thorchain/),
[`../../packages/boltz/`](../../packages/boltz/)). What remains is `EthFS` (`ETHFS_0_1`): [`ethfs-node.ts`](ethfs-node.ts) reads files from the FileStore and stores them as one series of transactions, over the
person's Ethereum node and the wallet, and [`ethfs-uploads.ts`](ethfs-uploads.ts) is the record of the series it is confirming and sending, and the hold an account has on its next nonces while one runs. It stays here because it
calls the Ethereum and wallet codes through the router and the wallet's shared sender, which no hosted page can reach yet; it leaves with the rest of the built-in services.

**Tied to Electron.** No file here: they run under plain vitest, over the environment they are given.

**What it depends on.** [`../standards/`](../standards/) (the provider type, the environment of a built-in provider, the router's `callInternal` and its mark of a `limit` that is a wait for the account),
[`../wallet/series-sender.ts`](../wallet/series-sender.ts) (the loop that sends a signed series, which the EthFS record words and concludes) and
[`../wallet/site-nonces.ts`](../wallet/site-nonces.ts) (the door a series tells how each send ended: the type the record passes on), [`../../protocols/`](../../protocols/). Also [`../integrations/own-conditions.ts`](../integrations/own-conditions.ts), the registry that draws every row's health and that this folder registers the condition of its rows with.

**What it must never import.** The verifier host's code, or anything that opens a connection by itself: a node here reaches a network only through the router's calls.

**Owner stream.** `broker`.

## Design notes

**EthFS opens no connection and holds no key.** Every read is a call of `ETH_NET_0_1` and every signature a call of `ETH_0_1`, made through
the router as `internal:ethfs` for the site served, so the person's order of Ethereum nodes, a site's tunnel and the verified read path
apply to it without a line of its own; the router's reduction of a provider's error to a fixed wording means the plain reason of a refusal
or a failed step goes to the log (`ethfs: ...`), which `orivon://report` reads. The upload call answers once the series is planned: the record it
makes asks the person for the whole series, the only question, with a call of its own, so the planning is not taken from the time a sheet has,
and then runs the sending in the background through the wallet's shared sender, a transaction after the one before was mined, so one call never waits past the router's 60 seconds.
The record keeps its own words, ids, owner checks, kept hour and the hold an account has on its nonces; the sender keeps the order, the bound on the wait for a block and what the door is told.
A series takes the account's next nonces, so one account has one record awaiting its confirmation or sending at a time, whichever site asks. The
record of an upload is in memory, answered to the site that started it alone.

**Health.** A node is failing after three failed calls inside ten minutes, and works again on its next
answer (`node-conditions.ts`); `registerNodeConditions` (`builtins.ts`) gives that to the registry of conditions that draws every row's health.

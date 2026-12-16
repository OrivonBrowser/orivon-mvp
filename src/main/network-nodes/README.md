# `src/main/network-nodes/`: the list of the network nodes the main process runs under their own names, and the strike record of every node

**What lives here.** The place a built-in network node that is not a process of its own would be listed: [`builtins.ts`](builtins.ts) holds `NETWORK_NODES`, one entry per node (its row of the registry, the provider that answers for the row, and Orivon's own
integration level for it), and it is empty: no node works in the main process. The Bitcoin node, the prices node, the THORChain node, the Boltz node and the EthFS node are integrations the browser ships or adds at a profile's first start, run in the integration host
like an installed network node ([`../../packages/nodes/`](../../packages/nodes/), [`../../packages/thorchain/`](../../packages/thorchain/), [`../../packages/boltz/`](../../packages/boltz/), [`../../packages/ethfs/`](../../packages/ethfs/)).
What the folder keeps is the strike record ([`node-conditions.ts`](node-conditions.ts): three failed calls inside ten minutes make a node failing, one answer clears them) and the registration of that record with the registry of conditions, which a node of the list would use.

**Tied to Electron.** No file here: they run under plain vitest, over the environment they are given.

**What it depends on.** [`../standards/`](../standards/) (the provider type, the environment of a built-in provider and the router's `callInternal`), [`../../integrations/strikes.ts`](../../integrations/strikes.ts) (the strike counting) and
[`../integrations/own-conditions.ts`](../integrations/own-conditions.ts), the registry that draws every row's health and that this folder registers the condition of its rows with.

**What it must never import.** The verifier host's code, or anything that opens a connection by itself: a node here reaches a network only through the router's calls.

**Owner stream.** `broker`.

## Design notes

**Why the list stays.** A node that works in the main process, under its own name and with no host of its own, would be one entry of `NETWORK_NODES`: the rows, the providers and the levels all come from the list, so the code that reads them (the registry's built-ins, the provider table, the details of a row) needs no change when one is added. A node that can be an integration is one: it is judged, updated and removed as an installed one is.

**Health.** A node is failing after three failed calls inside ten minutes, and works again on its next
answer (`node-conditions.ts`); `registerNodeConditions` (`builtins.ts`) gives that to the registry of conditions that draws every row's health, for the rows of the list.

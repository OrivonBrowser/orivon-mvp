# `src/main/network-nodes/`: the network nodes the main process runs under their own names

**What lives here.** Orivon's built-in network nodes that are not a process of their own: a node that asks a public service in the
main process. [`builtins.ts`](builtins.ts) is the list, `NETWORK_NODES`, one entry per node: its row of the registry, the provider
that answers for the row, and Orivon's own integration level for it. A node adds one entry. The Bitcoin node and the prices node are not here: they are
rows added from a site's files at a profile's first start ([`../preinstalled/`](../preinstalled/)), and the THORChain node is an integration the browser ships ([`../../packages/thorchain/`](../../packages/thorchain/)); each runs in the integration host like an installed network node.
[`boltz-node.ts`](boltz-node.ts) is the Lightning node (`Boltz (api.boltz.exchange)`, `BOLTZ_NET_0_1`, Integration L1) over
[`../../payments/clients/boltz.ts`](../../payments/clients/boltz.ts); it answers the browser's own payments and no site. A swap it fails to
make after the request may have reached Boltz is a `timeout`, never `unavailable`, so the router does not try another provider and make the swap twice.
[`ethfs-node.ts`](ethfs-node.ts) is `EthFS` (`ETHFS_0_1`): files read from the FileStore and stored as one series of transactions, over the
person's Ethereum node and the wallet, and [`ethfs-uploads.ts`](ethfs-uploads.ts) is the record of the series it is confirming and sending, and the hold an account has on its next nonces while one runs.
[`serve-check.ts`](serve-check.ts) is the check on whom a call serves. [`node-fetch.ts`](node-fetch.ts) is how a node reaches the
network, and [`main-nodes.ts`](main-nodes.ts) gives it Electron's sessions and the tunnel's route.

**Tied to Electron.** Only `main-nodes.ts`. The rest runs under plain vitest, over the fetch it is given.

**What it depends on.** [`../standards/`](../standards/) (the provider type, the environment of a built-in provider, the router's `callInternal` and its mark of a `limit` that is a wait for the account),
[`../wallet/series-sender.ts`](../wallet/series-sender.ts) (the loop that sends a signed series, which the EthFS record words and concludes) and
[`../wallet/site-nonces.ts`](../wallet/site-nonces.ts) (the door a series tells how each send ended: the type the record passes on),
[`../route/`](../route/) (`own-requests.ts`, the tunnel's route for a node), [`../verifier/node-route.ts`](../verifier/node-route.ts)
(the setting that sends the nodes through the tunnel), [`../../protocols/`](../../protocols/), [`../../payments/clients/`](../../payments/clients/)
(the Boltz client) and [`../../broker/`](../../broker/) (a SOCKS5 provider).

**What it must never import.** The verifier host's code, or anything that opens a connection by itself: a node reaches the network
through `node-fetch.ts` and nothing else.

**Owner stream.** `broker`.

## Design notes

**A node has an identity of its own.** The fetch of a node is HTTPS over a SOCKS5 route signed in as `local-node:<name>` while the
whole browser is on the tunnel and "Use tunnel to run network nodes" is on, as the local IPFS and Swarm nodes are, and it has no way
out when that route is gone. It never rides the shared identity of Orivon's own requests, nor a site's or an integration's. Otherwise
it leaves as the local nodes do beside the tunnel: the session that follows the system's proxy alone while the browser is on the
tunnel, the ordinary one when it is not, so a proxy the system sets is never gone around.

**A call serves a site only where the verifier would.** A call made for a website on a tunnel of its own is answered only while
`nodesMayServeTunnelSites` holds for that tunnel, and `unavailable` otherwise (so is a call that serves a website in a tunnel's profile, which names the tunnel and no origin of its own); one made for an app routed through a tunnel is
`unavailable`, since the node would leave by its own route and not the app's. A node the browser ships as an integration is held to the route of its own origin instead, as an installed one is.

**The level is Orivon's.** Integration L1 is the label of a public server nobody checks, and the row reads it under the provider that
answers for it. A score provider's verdict on the `integration` subject does not replace it yet: the level shown for a node is set from what the
node connects to, while a provider's verdict of the node's `integration:builtin:` identifier is its mark and the cap on a page
that rests on it. *Provisional*: reading that verdict for the node's own level would settle it. A node a third party
installs never labels itself.

**A swap that may have been made is a `timeout`.** The router offers a call to the next provider when one answers
`unavailable`, which would make a swap twice; so a request Boltz refused is `invalid`, a refusal before anything was sent (a tunnel the node may not serve) is `unavailable`, and every other failure of a write is `timeout`.

**A call is checked against every party it serves.** The tunnel rules above apply to the integration that asks and to the site or
app it asks for. The Boltz node does it through `serve-check.ts`; a payment of the browser's own has no origin of its own, so
only the site or app it is made for is looked at.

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
answer (`node-conditions.ts`).

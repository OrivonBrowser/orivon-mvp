# `src/main/network-nodes/`: the network nodes the main process runs under their own names

**What lives here.** Orivon's built-in network nodes that are not a process of their own: a node that asks a public service in the
main process. [`builtins.ts`](builtins.ts) is the list, `NETWORK_NODES`, one entry per node: its row of the registry, the provider
that answers for the row, and Orivon's own integration level for it. A node adds one entry. [`esplora-node.ts`](esplora-node.ts) is
the Bitcoin node (`mempool.space (Bitcoin)`, `BTC_NET_0_1`, Integration L1) over [`../../protocols/esplora/`](../../protocols/esplora/).
[`thornode-node.ts`](thornode-node.ts) is the THORChain node (`THORNode (Nine Realms, Liquify)`, `THORNODE_NET_0_1`, Integration L1) over
[`../../payments/clients/thornode-quorum.ts`](../../payments/clients/thornode-quorum.ts), which asks every operator of
[`../../payments/clients/thornode-operators.ts`](../../payments/clients/thornode-operators.ts); it answers the browser's own payments and no site.
[`boltz-node.ts`](boltz-node.ts) is the Lightning node (`Boltz (api.boltz.exchange)`, `BOLTZ_NET_0_1`, Integration L1) over
[`../../payments/clients/boltz.ts`](../../payments/clients/boltz.ts); it answers the browser's own payments and no site. A swap it fails to
make after the request may have reached Boltz is a `timeout`, never `unavailable`, so the router does not try another provider and make the swap twice.
[`price-node.ts`](price-node.ts) is `Chainlink prices` (`ETH_PRICE_0_1` and `BTC_PRICE_0_1`): the dollars of a Chainlink feed, read through the
person's Ethereum node.
[`ethfs-node.ts`](ethfs-node.ts) is `EthFS` (`ETHFS_0_1`): files read from the FileStore and stored as one series of transactions, over the
person's Ethereum node and the wallet, and [`ethfs-uploads.ts`](ethfs-uploads.ts) is the record of the series it is confirming and sending, and the hold an account has on its next nonces while one runs.
[`serve-check.ts`](serve-check.ts) is the check on whom a call serves. [`node-fetch.ts`](node-fetch.ts) is how a node reaches the
network, and [`main-nodes.ts`](main-nodes.ts) gives it Electron's sessions and the tunnel's route.

**Tied to Electron.** Only `main-nodes.ts`. The rest runs under plain vitest, over the fetch it is given.

**What it depends on.** [`../standards/`](../standards/) (the provider type, the environment of a built-in provider, the router's `callInternal` and its mark of a `limit` that is a wait for the account),
[`../wallet/series-sender.ts`](../wallet/series-sender.ts) (the loop that sends a signed series, which the EthFS record words and concludes) and
[`../wallet/site-nonces.ts`](../wallet/site-nonces.ts) (the door a series tells how each send ended: the type the record passes on),
[`../../wallet/eth/chainlink.ts`](../../wallet/eth/chainlink.ts) (the feeds, and what makes an answer a price),
[`../route/`](../route/) (`own-requests.ts`, the tunnel's route for a node), [`../verifier/node-route.ts`](../verifier/node-route.ts)
(the setting that sends the nodes through the tunnel), [`../../protocols/`](../../protocols/), [`../../payments/clients/`](../../payments/clients/)
(the THORNode and Boltz clients) and [`../../broker/`](../../broker/) (a SOCKS5 provider).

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
`nodesMayServeTunnelSites` holds for that tunnel, and `unavailable` otherwise; one made for an app routed through a tunnel is
`unavailable`, since the node would leave by its own route and not the app's.

**The level is Orivon's.** Integration L1 is the label of a public server nobody checks, and the row reads it under the provider that
answers for it. A score provider's verdict on the `integration` subject does not replace it yet: the level shown for a node is set from what the
node connects to, while a provider's verdict of the node's `integration:builtin:` identifier is its mark and the cap on a page
that rests on it. *Provisional*: reading that verdict for the node's own level would settle it. A node a third party
installs never labels itself.

**A broadcast that may have been sent is a `timeout`.** The router offers a call to the next provider when one answers
`unavailable`, which would send a transaction twice; so a broadcast the explorer refused (a 400) is `invalid`, a refusal before
anything was sent (a tunnel the node may not serve) is `unavailable`, and every other failure is `timeout`.

**A call is checked against every party it serves.** The tunnel rules above apply to the integration that asks and to the site or
app it asks for. The THORChain node does it through `serve-check.ts`; a payment of the browser's own has no origin of its own, so
only the site or app it is made for is looked at.

**The THORChain node answers the browser's own payments.** Its code is `browserOnly`, so a site's ask for it never reaches the node
(the router denies it, and the broker reads the ask as one for a code nothing defines). A quote sends the pair and the amount; the
destination, the refund address and the memo go in only when the facilitator names them after the person has paid. What the node
returns is a claim at Integration L1: the facilitator checks it. The vaults are the exception to taking one server's answer: every operator is asked and a chain has a vault only where all
that answer name the same address and router, at least two answering (`agreedBy` says which); a disagreement or an operator that did not answer is logged, and with fewer than two
operators the call is `unavailable`. A read of the vaults on which the operators differ on a chain this build pays (Bitcoin, and Ether on Ethereum) is a strike of its own
kind (`node-conditions.ts`: 'the operators differed on the vault'), which an answer to a quote or a status does not clear and an agreed read does; three
inside ten minutes make the row failing. That Liquify's gateway answers without a key and is run by a party independent of Nine Realms is *provisional*:
a practice test against the real operators settles it.

**EthFS opens no connection and holds no key.** Every read is a call of `ETH_NET_0_1` and every signature a call of `ETH_0_1`, made through
the router as `internal:ethfs` for the site served, so the person's order of Ethereum nodes, a site's tunnel and the verified read path
apply to it without a line of its own; the router's reduction of a provider's error to a fixed wording means the plain reason of a refusal
or a failed step goes to the log (`ethfs: ...`), which `orivon://report` reads. The upload call answers once the series is planned: the record it
makes asks the person for the whole series, the only question, with a call of its own, so the planning is not taken from the time a sheet has,
and then runs the sending in the background through the wallet's shared sender, a transaction after the one before was mined, so one call never waits past the router's 60 seconds.
The record keeps its own words, ids, owner checks, kept hour and the hold an account has on its nonces; the sender keeps the order, the bound on the wait for a block and what the door is told.
A series takes the account's next nonces, so one account has one record awaiting its confirmation or sending at a time, whichever site asks. The
record of an upload is in memory, answered to the site that started it alone.

**Health.** A node is failing after three failed calls inside ten minutes (no explorer could answer), and works again on its next
answer (`node-conditions.ts`). The THORChain node's strikes for operators that differ on the vaults are the exception: they are kept apart from the failed calls, and
only a read in which the operators agree clears them.

**A price is a read through the person's Ethereum node.** `Chainlink prices` opens no connection: it asks `ETH_NET_0_1_READONLY` for one
`latestRoundData()` of the coin's USD proxy, as a nested call of the browser's own principal made on behalf of whoever the call serves, so
that node's route, limits and health apply to it. It answers `USD` and nothing else, as one source, from a feed no older than two hours; the
tunnel rules above are checked here too, since the Ethereum node sees the browser as the caller. Its level is that of the provider that
answers the read group of `ETH_NET_0_1` first (`ConnectionLevels.follow`), and "not rated" while none does. One row, listed with
`ETH_PRICE_0_1`, answers both codes; a Bitcoin price node a person installs answers after it until the row is turned off. *Provisional*:
a built-in row that can stand in the list of each code it answers would settle it. A test network has no price.

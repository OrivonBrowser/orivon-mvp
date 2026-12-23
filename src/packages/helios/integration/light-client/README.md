# `src/packages/helios/integration/light-client/`: the Helios light client behind one provider

**What lives here.** `light-client.ts` (Helios, behind one EIP-1193 provider), `helios-errors.ts`,
`beacon-failover.ts` (the beacon servers asked in turn: what counts as an answer, and how long one may be silent), `server-tally.ts` (how often each server answered, refused, stayed silent or could not be found, by its place in the list, which a bug report states), `cert-dates.ts` (a computer whose date makes servers' certificates look wrong),
`rpc-failover.ts` (asking execution RPCs in turn, hedging, giving up on one that hangs, waiting out a rate limit, and keeping why each failed), `rate-limited.ts` (waiting for a beacon server that says it is asked too often, when no other gives the answer), `server-pacing.ts` (a rate-limited server's share of requests), `pinned-reads.ts` (what a block hash fixes, asked once) and `server-troubles.ts` (each server's trouble in one read), `single-send.ts` (a signed transaction, sent once), `server-ask.ts` (the servers' list of logs, and their fee history, which Helios has no case for), `server-reads.ts` (a provider that sends `eth_getLogs` and `eth_getTransactionByHash` to the same servers through that failover, for the history Helios cannot prove), `clock.ts` (a clock behind or ahead of the chain), `client-factories.ts` (each chain's client), `lane-dispatcher.ts` (the one `globalThis.fetch` a process of clients shares), `gnosis-build.ts` (what the Helios package's page shares of Gnosis Chain's client: its provider, the glue's shape and the start of the client over it), `rpc-form.ts` (a balance and a count written as the JSON-RPC writes them), and three files about the servers' addresses: `lane-names.ts` (the names Helios is given and the
words it says back), `lane-fetch.ts` (which fetch carries a request to which server) and `chain-check.ts` (a server that is not of the chain the client follows).
What an address may be, and how one is shown masked, are rules every process shares, so they are not here: see [`../../../../protocols/servers`](../../../../protocols/servers).

**What it depends on.** The generic machinery of core: [`../../../../protocols/servers`](../../../../protocols/servers) (`endpoint-mask.ts` and `server-address.ts`), [`../../../../protocols/verifier-host/egress.ts`](../../../../protocols/verifier-host/egress.ts) (`WebFetch` and the allowlisted fetch), [`../chain-params.ts`](../chain-params.ts), [`../../../../protocols/route-pace.ts`](../../../../protocols/route-pace.ts) (`pace.ts` takes the waits of a route from it),
[`../../../../protocols/gateways/race.ts`](../../../../protocols/gateways/race.ts) and [`../../../../protocols/gateways/gateway-health.ts`](../../../../protocols/gateways/gateway-health.ts) (the race and the cooldown record `rpc-failover.ts` uses, reused rather than copied), [`../../../../protocols/resolution/slots.ts`](../../../../protocols/resolution/slots.ts) (`server-pacing.ts`'s turns) and
`@a16z/helios`. Its own vocabulary, the config a client is started with, the state it reports, the form of a checkpoint root and the waits of a route, is `protocol.ts` and `pace.ts` here: core's verifier host knows none of it.

**What it must never import.** [`../../../../main`](../../../../main) beyond type-only imports, `electron`, or a Node module at load: the files here are bundled into the package's page.

**A beacon request that fails is asked of a second server, and so is one the first has sent nothing for in 2 s; a first server found unreachable is held back for an hour** (`beacon-failover.ts`, `beacon-reach.ts`; the rules are in [`DESIGN.md`](DESIGN.md)).

**Owner stream.** `ens-ipfs`.

The reasons behind the shape of the client are in [`DESIGN.md`](DESIGN.md).

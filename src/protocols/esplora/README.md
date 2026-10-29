# `src/protocols/esplora/`: the Esplora client behind the Bitcoin node

**What lives here.** [`client.ts`](client.ts), a client of the Esplora REST routes that mempool.space and blockstream.info both
serve, over an injected `fetch`: the coins of an address (`utxos`), a transaction's status and bytes (`tx`, `txHex`), the fee estimates,
the chain's height (`tip`), an address's history (`addressTxs`, paged, with the net change to the address in each transaction) and
`broadcast`. [`endpoints.ts`](endpoints.ts) names the servers, in the order they are asked.

**Not tied to Electron.** Durable. It makes no request of its own.

**What it depends on.** Nothing.

**What it must never import.** `electron`, any `node:*` module, and every other `src/` directory. The caller hands it the one `fetch`
it may use, so how a request leaves (the tunnel, the system's proxy, a test's loopback) is the caller's.

**Owner stream.** `broker`.

## Design notes

**A read passes over a server that cannot answer it; a broadcast is sent once.** A read goes to the first server and moves to the
next on a failed connection, a status other than 200, 400 or 404, an answer that is not the JSON or text it should be, a field out of
range, or more than 1 MiB. A 400 is the request's fault and is final (`invalid`); a 404 moves on, and a transaction is `null` only
when every server that answered said it does not know it. A broadcast is one POST to the first server: a second send, here or to
the other server, could be a different outcome of the same spend, so a failure is `unavailable` and nothing is repeated.

**Nothing is cut short.** An address with more transactions than the Bitcoin module can carry (1000) is `limit`, never a history
that stops early, since a page adds a history up.

**A request carries only what was asked about.** An address or a transaction id is checked before any request is made, so a
malformed one never leaves this computer.

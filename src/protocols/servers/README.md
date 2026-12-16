# `src/protocols/servers/`: the address of a server the person names

**What lives here.** The two rules every process applies alike to an address the person types for a server of their own
(an Ethereum execution or beacon server, a Swarm or IPFS node, a model endpoint). Both are pure code, with no I/O.
[`endpoint-mask.ts`](endpoint-mask.ts) shows an address masked (`host[:port]`, then `/••••` when there is a path or a
query, and a host label that looks like a key hidden), because an address may carry an access key that no screen, log,
report or error may hold; it also says whether a host is a loopback or private literal (`isLocalLiteral`) and which parts of an
address are secret (`secretParts`, `isWholeAddress`). [`server-address.ts`](server-address.ts) says what an address may be and
why one is refused, in words the Settings page shows without repeating the address (`serverAddressProblem`), and holds the one
rule for "could this host be on the internet" (`isInternetHost`) that the settings store, the Settings page, the host's own
re-check and the egress policy share.
[`log-window.ts`](log-window.ts) holds the widest range of blocks one log query of a server may name, the one number the answer that refuses a wider range as `limit` and a reader that pages old history by it both go by.

**What it depends on.** [`../../broker/policy/address.ts`](../../broker/policy/address.ts) (the classification of an address
literal), [`../address.ts`](../address.ts) (the hosts the verifier serves) and [`../reserved-names.ts`](../reserved-names.ts)
(the home-network suffixes).

**What it must never import.** `electron`, `node:*`, any package, anything under [`src/main/`](../../main/), and any
protocol's code or the verifier host: the settings page, the main process and the verifier host all import these files, so an
edge out of them would load that code into each.

**Durable.** Not tied to Electron.

**Owner stream.** `ens-ipfs`.

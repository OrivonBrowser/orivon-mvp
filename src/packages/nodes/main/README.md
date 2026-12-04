# `src/packages/nodes/main/`: how the browser carries and starts its Bitcoin node and prices node

**What lives here.** What the browser does so that the two pages in [`../integration/`](../integration/) run the way an installed network node does. Their files are embedded in the browser when it is built, pinned by one hash and served
through the loader's own path ([`../../../main/shipped-bundle/`](../../../main/shipped-bundle/)); each principal is an integration principal at an origin no site can hold; and what each may use is recorded once, as an
install's answer would have been, by the grant seed every shipped integration shares. Everything else is the installed path: the rows are read by the registry like any row, each host is started from its row, and a call is
answered through the registry by the provider the person's order puts first.

| File | Job |
|---|---|
| `index.ts` | The door: the declarations, the row ids and keys, `NODES_ORIGIN`, `embeddedNodesBundleHash`, `nodesRows` and `NODES_SHIPPED`, which is all core imports of the package |
| `assemble.ts` | Names the files (the two pages and their scripts) and hands them to the shipped-bundle assembly; the build runs it once |
| `embedded.ts` | The one place the build leaves the bundle: `embeddedNodesBundle`, which throws when the build left none, and `embeddedNodesBundleHash`, absent when there is none |
| `rows.ts` | `nodesRows`: the two registry rows, each describing a row that runs the bundle, with the principal, origin and declaration an installed node's row has |
| `host-spec.ts` | `NODES_SHIPPED`: for each declaration its principal, its row id and the `HostSpec` of its host, from the embedded bundle by the shipped-bundle host spec |

**Tied to Electron?** `host-spec.ts` (through the host service types) is tied to Electron; the other files import nothing from `electron` and run under plain vitest.

**What it depends on.** [`../../../main/integration-host/`](../../../main/integration-host/) (the host spec), [`../../../main/shipped-bundle/`](../../../main/shipped-bundle/),
[`../../../broker/policy/`](../../../broker/policy/).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches these rows only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Two declarations of one origin are two integrations.** The bundle's manifest lists both declarations; each has its own principal (`integration:https://nodes.<RESERVED_HOST>#bitcoin`, `#prices`), its own grant record, its own host and its own
entry page, and the build writes one record of the shipped integration for each (`shipped-integrations/builtin-nodes-bitcoin.json`, `builtin-nodes-prices.json`), so the Web3 Score judges the two apart.

**Nothing here is a privilege.** The rows are `network-node` rows with a principal and a declaration, and the registry, the router, trust and Settings treat them by what they declare. The one place that knows them is this
folder and the line in `builtins/shipped.ts` that lists them; `tests/no-privilege.test.ts` fails when a file of serving, trust or Settings names them or branches on a node being built in, and
`tests/shipped-row-parity.test.ts` fails when the row the browser ships differs from the row an install of the same declaration writes.

**What each may use is what an accepted install would hold.** The Bitcoin node's grant holds the grant of its type and the two Esplora servers on port 443; the prices node's holds the grant of its type, no server, and every
group of `ETH_NET_0_1_READONLY`. The record is brought up to the declaration this build ships at each start, as an accepted update would, and never writes over a switch the person turned for something the declaration still names.

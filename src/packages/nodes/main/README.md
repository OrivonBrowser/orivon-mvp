# `src/packages/nodes/main/`: the door of the nodes packet

**What lives here.** The one file core imports of the package: the listing of the packet that holds the Bitcoin node and the prices node. The files themselves are `../packet.ts` and `../integration/`; the build turns them into the site
`nodes.orivon.eth` and the browser adds it at a profile's first start through the install every added site takes ([`../../../main/preinstalled/`](../../../main/preinstalled/)). After that the rows are ordinary added rows: the registry reads them like any
row, each host is started from its row's pinned copy, and a call is answered through the registry by the provider the person's order puts first.

| File | Job |
|---|---|
| `index.ts` | The door: `NODES_PACKET`, which names the site (its address, the ids of its two declarations and the account that publishes it). The one list that imports it is `../../../main/preinstalled/packets.ts` |

**Tied to Electron?** No: the file imports nothing from `electron` and runs under plain vitest. Durable.

**What it depends on.** The type of a listing, in [`../../../main/shipped-bundle/packet.ts`](../../../main/shipped-bundle/packet.ts), and the declarations in [`../integration/`](../integration/).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches these rows only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The rows are `network-node` rows an install wrote, and the registry, the router, trust and Settings treat them by what they declare. `tests/no-privilege.test.ts` fails when a file of core other than the list of the packets
names the rows, the origin or the package folder.

**Two declarations of one origin are two integrations, and the prices node is two rows.** Each declaration has its own principal (`integration:https://nodes.orivon.eth#bitcoin`, `#prices`), its own record of what the person accepted, its own host and its own
entry page; an install writes one row for each code a declaration names, so the prices node stands under `ETH_PRICE_0_1` and under `BTC_PRICE_0_1`, and the Web3 Score judges the two declarations apart.

**What each may use is what the install's answer recorded.** The question the first start answers as drawn leaves on what an Add leaves on: the Bitcoin node's two servers on port 443, and, for the prices node, every group of `ETH_NET_0_1_READONLY`.
`../tests/install.test.ts` fails when the as-drawn install records anything an Add of the same files does not, and `../tests/packet.test.ts` runs each declaration's install tests in a host with no network and no server.

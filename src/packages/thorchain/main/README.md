# `src/packages/thorchain/main/`: the door of the THORChain packet

**What lives here.** The one file core imports of the package: the listing of the packet that holds the THORNode node. The files themselves are `../packet.ts` and `../integration/`; the build turns them into the site
`thorchain.orivon.eth` and the browser adds it at a profile's first start through the install every added site takes ([`../../../main/preinstalled/`](../../../main/preinstalled/)). After that the row is an ordinary added row: the registry reads it
like any row, its host is started from the row's pinned copy, and a call is answered through the registry by the provider the person's order puts first.

| File | Job |
|---|---|
| `index.ts` | The door: `THORCHAIN_PACKET`, which names the site (its address, the id of its declaration and the account that publishes it). The one list that imports it is `../../preinstalled.ts` |

**Tied to Electron?** No: the file imports nothing from `electron` and runs under plain vitest. Durable.

**What it depends on.** The type of a listing, in [`../../../main/shipped-bundle/packet.ts`](../../../main/shipped-bundle/packet.ts), and the declaration in [`../integration/`](../integration/).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches this row only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The row is a `network-node` row an install wrote, and the registry, the router, trust and Settings treat it by what it declares. `tests/no-privilege.test.ts` fails when a file of core other than the list of the
packets names the row, the origin or the package folder, or branches on a node being built in.

**What it may use is what the install's answer recorded.** The question the first start answers as drawn leaves on what an Add leaves on: the grant of its type, the kind that reaches the two operators on port 443 (`https.connect`) and `browser-calls`, which every node that provides a code
only the browser calls is asked for. `../tests/install.test.ts` fails when the as-drawn install records anything an Add of the same files does not, and `../tests/packet.test.ts` runs the declaration's install tests in a host with no network
and no server. A grant is moved afterwards only by the update path, as for any added integration.

**The browser asks it, a site never does.** The code is `browserOnly`: a site's ask for it is answered as for a code nothing defines, and the router denies it to every principal but the browser's own, so this node and an installed one are asked by
the person's own payments and by nothing else. A call made for a website on a tunnel of its own is answered only while this origin's own requests leave by that tunnel (`checkFor`,
[`../../../main/standards/hosted-providers.ts`](../../../main/standards/hosted-providers.ts)), as for every hosted node.

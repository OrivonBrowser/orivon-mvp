# `src/packages/thorchain/main/`: the door of the THORChain packet

**What lives here.** The door core imports of the package: the listing of the packet that holds the THORNode node and the swap, and the carry of an earlier version's swaps. The files themselves are `../packet.ts` and `../integration/`; the build turns them into the site
`thorchain.orivon.eth` and the browser adds it at a profile's first start through the install every added site takes ([`../../../main/preinstalled/`](../../../main/preinstalled/)). After that the row is an ordinary added row: the registry reads it
like any row, its host is started from the row's pinned copy, and a call is answered through the registry by the provider the person's order puts first.

| File | Job |
|---|---|
| `index.ts` | The door: `THORCHAIN_PACKET`, which names the site (its address, the id of its declaration and the account that publishes it), and `THORCHAIN_PAYMENT_CARRY`. The one list that imports it is `../../preinstalled.ts` |
| `earlier-legs.ts` | A THORChain leg of an earlier version, read into what a leg of this package keeps: the same signed bytes, the payout to follow, the note, and how long unsent bytes may still go. The earlier record holds all of it, so no other file is read |

**Tied to Electron?** No: these files import nothing from `electron` and runs under plain vitest. Durable.

**What it depends on.** The types of a listing and a carry, in [`../../../main/shipped-bundle/packet.ts`](../../../main/shipped-bundle/packet.ts), the words of an ended leg in [`../../../main/payments/executors/executor.ts`](../../../main/payments/executors/executor.ts), and the declarations and the note in [`../integration/`](../integration/).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches this row only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The row is a `network-node` row an install wrote, and the registry, the router, trust and Settings treat it by what it declares. `tests/no-privilege.test.ts` fails when a file of core other than the list of the
packets names the row, the origin or the package folder, or branches on a node being built in.

**What it may use is what the install's answer recorded.** The question the first start answers as drawn leaves on what an Add leaves on: the grant of its type and the kind that reaches the two operators on port 443 (`https.connect`).
`../tests/install.test.ts` fails when the as-drawn install records anything an Add of the same files does not, and `../tests/packet.test.ts` runs the declaration's install tests in a host with no network and no server. A grant is moved
afterwards only by the update path, as for any added integration.

**A carry keeps what protects the money.** What was signed stays signed and is never signed again; unsent bytes keep a time after which they are never sent; an allowance that may be on its way keeps its nonce held; a leg this cannot
read stays as it is written. `tests/earlier-legs.test.ts` holds each on leg states recorded with the earlier code.

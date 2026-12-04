# `src/packages/thorchain/main/`: how the browser carries and starts its THORChain node

**What lives here.** What the browser does so that the page in [`../integration/`](../integration/) runs the way an installed network node does. Its files are embedded in the browser when it is built, pinned by one hash and
served through the loader's own path ([`../../../main/shipped-bundle/`](../../../main/shipped-bundle/)); its principal is an integration principal at an origin no site can hold; and what it may use is recorded once, as an
install's answer would have been, by the grant seed every shipped integration shares. Everything else is the installed path: the row is read by the registry like any row, the host is started from the row, and a call is
answered through the registry by the provider the person's order puts first.

| File | Job |
|---|---|
| `index.ts` | The door: the declaration, the row id and key, `THORCHAIN_ORIGIN`, `embeddedThorchainBundleHash`, `thorchainRows` and `THORCHAIN_SHIPPED`, which is all core imports of the package |
| `assemble.ts` | Names the files (the page and its script) and hands them to the shipped-bundle assembly; the build runs it once |
| `embedded.ts` | The one place the build leaves the bundle: `embeddedThorchainBundle`, which throws when the build left none, and `embeddedThorchainBundleHash`, absent when there is none |
| `rows.ts` | `thorchainRows`: the registry row, describing a row that runs the bundle, with the principal, origin and declaration an installed node's row has |
| `host-spec.ts` | `THORCHAIN_SHIPPED`: the declaration, its principal, its row id and the `HostSpec` of its host, from the embedded bundle by the shipped-bundle host spec |

**Tied to Electron?** `host-spec.ts` (through the host service types) is tied to Electron; the other files import nothing from `electron` and run under plain vitest.

**What it depends on.** [`../../../main/integration-host/`](../../../main/integration-host/) (the host spec), [`../../../main/shipped-bundle/`](../../../main/shipped-bundle/),
[`../../../broker/policy/`](../../../broker/policy/).

**What it must never import.** The renderer; the verifier host or anything under `../../../main/verifier/`: serving reaches this row only through the registry and the router, as it reaches any row.

**Owner stream.** `integrations`.

## Design notes

**Nothing here is a privilege.** The row is a `network-node` row with a principal and a declaration, and the registry, the router, trust and Settings treat it by what it declares. The one place that knows it is this folder and the
line in `builtins/shipped.ts` that lists it; `tests/no-privilege.test.ts` fails when a file of serving, trust or Settings names it or branches on a node being built in, and `tests/shipped-row-parity.test.ts` fails when the row the
browser ships differs from the row an install of the same declaration writes.

**What it may use is what an accepted install would hold.** The grant of its type, the kind that reaches the two operators on port 443 (`https.connect`) and `browser-calls`, which every node that provides a code only the browser calls is asked for. The record is brought up
to the declaration this build ships at each start, as an accepted update would, and never writes over a switch the person turned for something the declaration still names.

**The browser asks it, a site never does.** The code is `browserOnly`: a site's ask for it is answered as for a code nothing defines, and the router denies it to every principal but the browser's own, so the shipped node and an
installed one are asked by the person's own payments and by nothing else. A call made for a website on a tunnel of its own is answered only while this origin's own requests leave by that tunnel
(`checkFor`, [`../../../main/standards/hosted-providers.ts`](../../../main/standards/hosted-providers.ts)), as for every hosted node.

# `src/packages/thorchain/integration/`: the page of the THORChain node

**What lives here.** The source of one hidden page, a `network-node` integration with `hosting: 'page'`. The browser bundles the page into one script, puts it in a bundle with a manifest that declares the integration like any
site would, pins it when the browser is built and serves it from the integration's own session ([`../main/`](../main/)). The page runs exactly as an installed node's does: it provides the functions of its code
(`provide`), refuses a request that is not well formed or that the operators refuse (`refusal`, which the asker reads as `invalid` and which ends the walk), says in words of its own when its operators differ on a vault
(`condition`) and holds no privilege a third party's node lacks. It makes its requests with its own `fetch`, which the broker holds to the two servers it declares.

| File | Job |
|---|---|
| `declaration.ts` | The declaration (`THORNODE_DECLARATION`), the origin, the row id and key, the servers read from the operators, and the manifest the bundle carries. Read by the build and by the browser |
| `thornode-row.ts` | The functions of `THORNODE_NET_0_1`: `quote`, `inboundAddresses` and `depositStatus`, over the THORNode client and the quorum of operators, and the condition the page reports while the operators differ |
| `pages.ts`, `thornode-host.ts` | The document and the script it loads, which hands the row to the browser |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `thornode-host.ts` is the only one that touches `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declaration, [`../../../integrations/reserved-origin.ts`](../../../integrations/reserved-origin.ts) for the name its origin is built
from, and the THORNode client, the quorum of operators, the operator list and the THORChain asset table of core ([`../../../payments/`](../../../payments/), named in [`../README.md`](../README.md)).

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, or a module that reaches a network by itself. The page script names one `globalThis.fetch`, and a unit test
(`../main/tests/bundle.test.ts`) fails when it names another way out.

**Owner stream.** `broker`.

## Design notes

**The vaults are the one answer checked here.** The vaults are read from every operator and a chain has a vault only where all of them name the same address and router, at least two answering (`thornode-quorum.ts`); a quote and a
deposit's status come from the first operator that answers and are checked against the vault and the destination chain by the facilitator. The quorum is code this package ships: an installed node that provides the code names the
vaults on its own word, and stands after this one in the person's order unless the person moves it (`docs/architecture/security-model.md`, the row on a THORNode that redirects a swap).

**A disagreement is a condition, not a failure.** While the operators name different vaults for a chain the build pays, the page reports the matter `vaults` in its own words; a read in which they agree clears it. Three reads in ten minutes
make the row read "Failing: THORNode (Nine Realms, Liquify) says the operators name different vaults, 3 times". The node stays in the order of providers and still answers quotes while it stands, and a quote does not clear it.

**A failure reads as the walk expects.** A request that is not well formed, and a request an operator refuses (a pair it does not offer, an amount below its floor), end as `refusal`; every other failure is thrown, which the router reads
as `unavailable`, so the next provider of the code is asked.

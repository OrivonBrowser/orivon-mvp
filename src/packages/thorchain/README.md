# `src/packages/thorchain/`: the THORChain package

**What it is.** The THORChain node that comes with the browser, as a `network-node` integration of its own bundle served at `https://thorchain.<RESERVED_HOST>`: `builtin:thornode` (`THORNODE_NET_0_1`: a swap's quote, the vaults a
deposit goes to and a deposit's status, from the THORNode operators Nine Realms and Liquify). It hosts a hidden page that provides its code, declared as any installed network node declares itself, and not core
([`../README.md`](../README.md) says what that means). Its principal is `integration:https://thorchain.<RESERVED_HOST>#thornode`; the Web3 Score judges it under `integration:<bundle hash>#thornode`. Only the browser's
own payments ask it: the code is `browserOnly`, and the grant `browser-calls` ("Answers your browser's own payments") is among what the shipped row holds from the first start, as an installed copy is asked for it.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration, the page and the row it provides: the quotes, the vaults and the status of a deposit over the THORNode client and the quorum of operators ([`README.md`](integration/README.md)) | No: plain TypeScript for a Chromium page |
| `main/` | How the browser carries and starts the host: the bundle's assembly and embedding, the host spec ([`README.md`](main/README.md)) | `host-spec.ts`, through the host service types |
| `main/index.ts` | The door: the declaration, the row id and key, `THORCHAIN_ORIGIN`, `embeddedThorchainBundleHash`, `thorchainRows` and `THORCHAIN_SHIPPED` | As `main/` |

**What it may import.** Core's generic machinery, and among its own folders only what points the same way: `main/` takes `integration/`, and `integration/` takes neither `main/` nor `electron`. It imports one thing of core's
that is not generic, the THORNode client and the quorum of operators (`src/payments/clients/thornode*.ts`) and the THORChain asset table (`src/payments/facilitators/thorchain-assets.ts`), which the facilitator
that swaps through THORChain uses too and which stay core's; `../tests/boundary.test.ts` names exactly these. The build bundles `integration/` into the page's script. **What it must never import.** Another package.
**What core must never import** of it: anything but `main/index.ts`.

**Not here.** The shipped-bundle assembly, storage and grant that every shipped integration shares ([`../../main/shipped-bundle/`](../../main/shipped-bundle/)), the lists that carry this one
([`../../main/integrations/builtins/shipped.ts`](../../main/integrations/builtins/shipped.ts), [`../../main/integrations/builtins/packaged-nodes.ts`](../../main/integrations/builtins/packaged-nodes.ts)) and the host a bundle runs in
([`../../main/integration-host/`](../../main/integration-host/)) are core's. The facilitator and the executor that swap through THORChain ask this node through the router and are core's ([`../../main/payments/`](../../main/payments/)).

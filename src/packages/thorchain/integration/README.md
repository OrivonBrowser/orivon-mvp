# `src/packages/thorchain/integration/`: the page of the THORChain node

**What lives here.** The source of two hidden pages: the `network-node` `thornode` and the `payment` `swap`, both with `hosting: 'page'`. The build bundles each into one script and puts it in the files of the packet with a manifest that declares them like any
site would (`../packet.ts`). Each page provides the functions of its code (`provide`), refuses a request that is not well formed (`refusal`, which the asker reads as `invalid`) and holds no privilege a third party's integration lacks. The node makes its requests
with its own `fetch`, which the broker holds to the two servers it declares; the swap reaches nothing itself and asks the node and the person's chain nodes through the codes it uses.

| File | Job |
|---|---|
| `declaration.ts` | Both declarations, the site's address and origin, the card's words and the manifest the packet carries |
| `thornode-row.ts` | The functions of `THORNODE_NET_0_1`, and the condition the page reports while the operators differ |
| `thornode.ts`, `thornode-quorum.ts`, `thornode-operators.ts` | The client of one THORNode, the quorum that names a vault only where the operators agree, and the operators |
| `swap-row.ts` | The functions of `FACILITATOR_0_2`: the quote, the check of a payee, the deposit and the status |
| `thorchain-assets.ts`, `thorchain-checks.ts`, `thorchain-memo.ts`, `router.ts`, `calls.ts` | What the swap serves and how each asset is spelled; what is checked of THORChain's answers; the memo the page writes itself; the router it deposits to and its calls and events |
| `keep.ts` | The note a leg keeps, versioned: where it pays out and what an Ethereum deposit must log |
| `payout.ts`, `node-reads.ts` | What makes a swap done or refunded, read on the destination chain, and the reads through the codes |
| `pages.ts`, `thornode-host.ts`, `swap-host.ts` | The documents and the scripts they load |

**Tied to Electron?** No. Every file is plain TypeScript for a Chromium page and runs under plain vitest; `thornode-host.ts` is the only one that touches `window`. Durable: nothing here would change with the engine.

**What it depends on.** [`../../../contracts/`](../../../contracts/) for the types of the host surface and of the declarations, the libraries of [`../../../wallet/`](../../../wallet/) (addresses, pinned tokens, the reading of a Bitcoin transaction) and the four files of core's payments that
[`../README.md`](../README.md) names.

**What it must never import.** `electron`, anything under `../main/` or core's `../../../main/`, or a module that reaches a network by itself. The page script names one `globalThis.fetch`, and a unit test
(`../tests/packet.test.ts`) fails when it names another way out.

**Owner stream.** `broker`.

## Design notes

**The vaults and the price are checked across operators.** The vaults are read from every operator and a chain has a vault only where all of them name the same address and router, at least two answering (`thornode-quorum.ts`). A quote that names no destination sets what the person
deposits, so every operator is asked: prices more than 3% apart, or one operator's alone, end it, and the one that pays out most is taken. A quote that names a destination, and a deposit's status, come from the first operator that answers and are checked against the vault and the destination chain by the facilitator. The quorum is code this package ships: an installed node that provides the code names the
vaults on its own word, and stands after this one in the person's order unless the person moves it (`docs/architecture/security-model.md`, the row on a THORNode that redirects a swap).

**A disagreement is a condition, not a failure.** While the operators name different vaults for a chain the build pays, the page reports the matter `vaults` in its own words; a read in which they agree clears it. Three reads in ten minutes
make the row read "Failing: THORNode (Nine Realms, Liquify) says the operators name different vaults, 3 times". The node stays in the order of providers and still answers quotes while it stands, and a quote does not clear it.

**A failure reads as the walk expects.** A request that is not well formed, and a request an operator refuses (a pair it does not offer, an amount below its floor), end as `refusal`; every other failure is thrown, which the router reads
as `unavailable`, so the next provider of the code is asked.

**The deposit is answered only on two operators' word, and the memo is the page's own.** The node's memo is read back and compared, never used. A vault is read again at `prepare`, and a deposit is sent within ten minutes of being prepared (`sendBy`, or the
router's expiry), because a vault named long ago may be retired.

**A payout is checked on the chain it is made on.** THORNode only names transactions; each is read with proof (Ethereum) or with its confirmations (Bitcoin) and counts only with the memo naming this deposit. An Ethereum deposit is in only when the
router logged it.

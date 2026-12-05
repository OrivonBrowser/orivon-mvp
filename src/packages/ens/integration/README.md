# `src/packages/ens/integration/`: the `.eth` resolver

**What lives here.** The resolver's reads and its page, as the hidden page of the integration runs them.

| File | What it is |
|---|---|
| `declaration.ts` | The `name-resolution` declaration: its codes, what it uses, `.eth`, the gateways; the manifest the packet is built with |
| `host.ts`, `pages.ts` | The page and the script that provides the four name codes through `window.orivonIntegration` |
| `answers.ts` | `NAMES_0_1`, `NAMES_0_2`, `NAMES_PAY_0_1` and `NAMES_OWNER_0_1` over the reads below, with the answer's proof word |
| `use-nodes.ts` | The person's Ethereum nodes as one entry of an `EthNetSelection`, read through the `ETH_NET_0_1_READONLY` handle of the call, and the tally of which reads were proven |
| `resolver.ts`, `resolver-pick.ts`, `chain-read.ts`, `contenthash-forms.ts`, `name.ts` | The records of a name: ENSIP-15 normalisation, the Universal Resolver, the contenthash decoded |
| `pay-to.ts`, `owner.ts` | The account a name is paid to on a coin, and the account that controls it |
| `records-answer.ts` | The records as `NAMES_0_1` writes them |
| `manager.ts`, `manager-words.ts` | The reads and words of changing a record; not served by the page yet |

**Not tied to Electron.** Durable. **What it may import.** Core's generic machinery (`src/protocols/resolution/`, `src/contracts/`); never `electron`, `node:*`, `src/main/` or another package.

**One entry, no rank among nodes.** The page is given the person's nodes through one handle, so the resolver sees a single node that answers or does not; the order of the nodes and the fallback between them are the browser's, and whether the handle's answers are proven is its word, tallied per answer.

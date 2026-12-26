# `src/packages/ens/integration/`: the `.eth` resolver

**What lives here.** The resolver's reads and its script, which the browser runs as a Worker with no document, storage or network of its own. The resolver only reads: it uses `ETH_NET_0_1_READONLY` and no other code, so it holds no key, no address and no broadcast, and a site's `setRecord` is answered `unavailable`. Changing a record is the record page in `../records/`.

| File | What it is |
|---|---|
| `declaration.ts` | The `name-resolution` declaration: its codes, what it uses, `.eth`, the gateways, and the contracts of the resolvers a change is signed at (which only describe the call to the sheet) |
| `host.ts`, `pages.ts` | The script that provides the four name codes through `self.orivonIntegration`, and the icon |
| `answers.ts` | `NAMES_0_1`, `NAMES_0_2`, `NAMES_PAY_0_1` and `NAMES_OWNER_0_1` over the reads below, with the answer's proof word |
| `use-nodes.ts` | The person's Ethereum nodes as one entry of an `EthNetSelection`, read through the `ETH_NET_0_1_READONLY` handle of the call, and the tally of which reads were proven |
| `resolver.ts`, `resolver-pick.ts`, `chain-read.ts`, `contenthash-forms.ts`, `name.ts` | The records of a name: ENSIP-15 normalisation, the Universal Resolver, the contenthash decoded |
| `pay-to.ts`, `owner.ts` | The account a name is paid to on a coin, and the account that controls it |
| `coin-types.ts` | The coins a name can be paid on and the account of each, from text and from the bytes ENSIP-9 stores: the package's own copy of the check core keeps as data (`src/standards/pay-accounts.json`) |
| `records-answer.ts` | The records as `NAMES_0_1` writes them |

**Not tied to Electron.** Durable. **What it may import.** Core's generic machinery (`src/protocols/resolution/`, `src/contracts/`); never `electron`, `node:*`, `src/main/` or another package.

**One entry, no rank among nodes.** The page is given the person's nodes through one handle, so the resolver sees a single node that answers or does not; the order of the nodes and the fallback between them are the browser's, and whether the handle's answers are proven is its word, tallied per answer.

**Who the owner is.** On ENSv1 a second-level `.eth` name is answered the holder of its registrar token, who may replace the manager the registry names; a wrapped name the holder the NameWrapper names; any other name, and an expired one, what the registry says. A name goes to ENSv1 only when the resolver set on the way is ENS's own mirror, known by its address (`ENSV1_RESOLVER`), and ENSv2 names no owner for the name: a contract that says it is the mirror is not, and an ENSv2 owner who sets the mirror is still the owner. A subname's own answer is as good as the registry its parent chose, so the publisher check also reads the parents' owners.

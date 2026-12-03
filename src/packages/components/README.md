# `src/packages/components/`: the components package

**What it is.** The part of what every Orivon is made of that is declared as an integration and not written into core ([`../README.md`](../README.md) says what that means). Today that is the
Web3 Score provider the browser ships (`builtin:attila`, a `web3-score` integration): its declaration, which is all of it, since a provider is data with no page, no host and no file to pin.
The shelf lists the row in `orivon.components`, with the browser's other parts of its own that core still holds.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | The declaration: the package's origin under the name the browser reserves (`https://components.orivon.invalid`), how the shelf lists it, and the Web3 Score provider it declares, with the id of its row | No: plain data over the contracts |
| `main/index.ts` | The door: the origin, the shelf entry and the provider rows | No |
| `main/tests/` | `no-privilege.test.ts`, which fails when core names the provider or branches on it being built in, and `score-row-parity.test.ts`, which holds the shipped row and an installed row of one declaration to one answer | n/a |

**How the browser treats the row.** As any Web3 Score provider the person installed, with one difference that is not the provider's own: a row served from the reserved name is the browser's, so
`scoreSourcesOf` marks its source `own`, and a provider marked `own` is shown by the name it gives (`../../trust/provider-name.ts`) and never qualified as a name another provider chose. Core reads the address
from the declaration for every row, and `migrateScoreProvider` takes the address of a reserved-origin row for the official provider.

**What it may import.** Core's generic machinery (`../contracts/`, `../integrations/`) and its own files. **What it must never import.** Another package, and anything of core outside the generic machinery.
**What core must never import** of it: anything but `main/index.ts`. **What core must never do:** name the provider, its address or its id outside `src/main/integrations/builtins/`, the one folder that describes the rows the browser ships.

**Not here.** The mapping from the door to a registry row ([`../../main/integrations/builtins/scores.ts`](../../main/integrations/builtins/scores.ts)), the list of providers the registry asks, the mixing of their answers and the
provider's own site and evaluations, which are core's or are published elsewhere.

# `src/packages/attila/`: the Attila package

**What it is.** The Web3 Score provider that comes with the browser, built into a site of its own and added to a profile at its first start, as an integration any site could offer. Durable except where marked.
The package is `orivon.attila`; its site is `attila-provider.orivon.eth` (a name a person can type into "Add from a site..."). A listing in [`../../main/preinstalled/packets.ts`](../../main/preinstalled/packets.ts) names it, last, so no install waits on asking a provider.
It declares one `web3-score` integration, `attila`: data, with no page, no host and no file to pin beyond its icon. After the first start the row is an added copy like any other: it follows the site's name to new versions, is removed by Remove, is off in private windows until the person allows it there, and is added back by "Add from a site...".

| File | What it is | Tied to Electron? |
|---|---|---|
| `integration/declaration.ts` | The declaration, the package's name and card text, and the manifest the site carries | No: plain data over the contracts |
| `integration/icon.png` | The mark the row and the card draw | n/a |
| `packet.ts` | The files of the site as `PacketContent`: a one-paragraph entry page, the icon (a Vite `?inline` import, read by the build in a vm with no `require`) and the manifest | No |
| `assets.d.ts` | The type of that import | No |
| `main/index.ts` | The door: `ATTILA_PACKET`, the listing the build's list names (name, address, declaration ids, publisher) | No |
| `main/tests/` | The packet assembles and carries the declaration; no file of core names the package but the list; the row and an installed copy of its declaration are one row | n/a |

**What core does with it.** Nothing of its own: the provider is any row of the `web3-score` type, asked in the person's order. A row whose origin the build's list pairs with a package is marked `listed` on its source (`ScoreSource.listed`), so the name it publishes is shown as it gives it, and a name another provider gives itself that holds it is shown with who said it. The icon is the one the packet carries, kept for a package the list pairs with its origin (`../../main/integrations/installed-icons.ts`).

**Provisional.** The site's name is a subname of its own, `attila-provider.orivon.eth`, apart from `attila.orivon.eth`, which serves the score files the declaration reads. The publisher the listing records is the account that owns the name when it has no entry of its own, and is read again once the name is created and serves the packet's files; both are set in `main/index.ts`, the one place the name is written.

**What it may import.** Core's generic machinery (`../../contracts/`, `../../main/shipped-bundle/packet.ts`) and its own files. **What it must never import.** Another package, and anything of core outside the generic machinery.
**What core must never import** of it: anything but `main/index.ts`. **What core must never do:** name the provider, its address, its id or its name outside the list of packets.

# `src/packages/search/`: the search package

**What it is.** The search engines that come with the browser (`orivon.search`), and not core ([`../README.md`](../README.md) says what that means). The package is a site's files: a one-paragraph page, an icon for each engine and a manifest that declares ten `search` integrations, each as a site would declare one: a name, the address a search goes to, the address that suggests, the keyword typed before a query, the mode it serves (`web3` for Orivon Search and Explore, `web2` for the rest) and the icon file that draws it. The build turns the folder into that site beside the main build and adds it at a profile's first start through the install every added integration takes (a packet: [`../../main/preinstalled/README.md`](../../main/preinstalled/README.md)), as the name `search-engines.orivon.eth`. From then on each engine is a row of that site, like any engine a person adds: its id is `https://search-engines.orivon.eth#<id>`, `search.engine` and `search.web3Engine` hold it, it can be removed, and it is drawn with the icon its own files carry.

| Path | What it is | Tied to Electron? |
|---|---|---|
| `integration/engines.ts` | The ten declarations, in the order a new profile lists them (Orivon Search first, so it is what a person who chose no Web3 engine searches with), each naming its icon file | No: plain data over `src/contracts/` |
| `integration/declaration.ts` | The manifest (`orivon.search`, its title and summary) and the page | No |
| `icons/` | The ten marks, with where each came from ([`icons/README.md`](icons/README.md)) | No |
| `icons.d.ts` | Types the icon imports of `packet.ts` | No |
| `packet.ts` | The files of the site, for the build ([`PacketContent`](../../main/shipped-bundle/packet.ts)): the page, the icons and the manifest; no script | No: the build runs it in a plain context |
| `main/index.ts` | The door: `SEARCH_PACKET`, the listing that names the site (`search-engines.orivon.eth`), the ten ids, who publishes the name, that a profile with the earlier nine is given Orivon Search ahead of Explore, and that Explore is where a missing provider is looked for | As `main/` |

**What it may import.** Core's contracts and the types of a packet (`../../contracts/`, `../../main/shipped-bundle/packet.ts`). **What it must never import.** Another package, or anything that runs in the main process.
**What core must never import** of it: anything but `main/index.ts`, which only the build's list of packets (`../preinstalled.ts`) imports.

**Not here.** The engine store and the address bar's search ([`../../main/browsing/`](../../main/browsing/)) and the functions that read a search row ([`../../main/integrations/builtins/search.ts`](../../main/integrations/builtins/search.ts)) are core's and treat every search integration alike. The four site shortcuts a new profile starts with (Wikipedia, YouTube, GitHub, OpenStreetMap) are the person's editable engines, not integrations: they are `resources/default-profile/site-engines.json`.

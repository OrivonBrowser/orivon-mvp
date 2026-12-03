# `src/packages/search/`: the search package

**What it is.** The search engines that come with the browser (`orivon.search`), and not core ([`../README.md`](../README.md) says what that means). Each is a `search` integration declared as a site
would declare it: a name, the address a search goes to, the address that suggests, the keyword typed before a query, and the mode it serves (`web3` for Explore, `web2` for the rest). The browser reads
each declaration the way it reads an installed engine's, so a row here holds nothing an installed engine lacks.

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `main/engines.ts` | The nine declarations, in the order a new profile lists them, the origin they are said to come from and the mark each is drawn with | No: plain data over `src/contracts/` |
| `main/index.ts` | The door: `SEARCH_ORIGIN` and `SEARCH_ROWS`, one `{ rowId, declaration, icon }` for each engine | As `main/` |

**What it may import.** Core's contracts and the reserved name (`../../contracts/`, `../../integrations/reserved-origin.ts`). **What it must never import.** Another package, or anything that runs in the main process.
**What core must never import** of it: anything but `main/index.ts`.

**Not here.** The rows that describe the engines to the registry ([`../../main/integrations/builtins/search.ts`](../../main/integrations/builtins/search.ts)), the engine store and the address bar's search
([`../../main/browsing/`](../../main/browsing/)) are core's and treat every search integration alike. The four site shortcuts a new profile starts with (Wikipedia, YouTube, GitHub, OpenStreetMap) are the person's
editable engines, not integrations: they are `resources/default-profile/site-engines.json`.

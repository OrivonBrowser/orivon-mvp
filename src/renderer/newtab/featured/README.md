# `featured/`: the Web3sites the new tab features, and their icons

**`featured.json`** lists them. Each is `{ id, name, summary, url, icon, category, community?, dock? }`:

| Field | What it is |
|---|---|
| `id` | A lowercase slug that never changes: a person's dock, Home and hidden apps name the app by it |
| `summary` | What the app does, 40 characters at most, for the list of all apps |
| `url` | A `.eth` name's site or a site by its own key, as the address bar takes either. Never a server's address |
| `icon` | A file in this folder; `null` draws the first letter of the name |
| `category`, `community` | The groups it shows in, from `CATEGORIES` and `COMMUNITIES` in [`../featured-model.ts`](../featured-model.ts) |
| `dock` | Its place in the dock of a person who never changed theirs; absent, it is in All apps alone |

Inside a group the apps stand in the order of their names, so none is placed before another by choice. What a person arranged (the dock, Home, folders,
hidden apps, and the app a new profile was given first) is kept per profile by [`src/main/newtab/`](../../../main/newtab/README.md).

**Before an app is added**, open its address in Orivon and see it work. An entry may carry `"hold": { "reason": "..." }`, set by hand while the port lags a
security or funds fix of the app it ports: `src/renderer/newtab/tests/featured-model.test.ts` fails while any entry has one, so the entry
leaves the file (or the port catches up and the `hold` is deleted) before the change can merge. The test checks the
flag, not the port's version: nothing here reads a port's version.

An icon is a 112 px opaque WebP with the plate it needs behind it drawn in, since the page cuts every icon to the same rounded square.
Each names the app it belongs to and is shown for nothing else; the marks belong to their owners.

| File | Source |
|---|---|
| `actualbudget.webp` | `https://github.com/actualbudget/actual/blob/1766241e3f4b3c578e424c4fa15f1eb83c0da17d/packages/desktop-electron/icons/icon.png` |
| `alcove.webp` | `ipfs://bafybeiae5xzocfz6zabhnozqiagexvcfj3qljcwgrzgnblzm3sfsmdmepu/android-chrome-512x512.png` |
| `asgardex.webp` | `https://github.com/asgardex/asgardex-desktop/blob/df0b8be7d28ed1addb8d8d4c4f299a8760773097/resources/icon.png` |
| `billiard.webp` | Two letters of its name on a colour, drawn here: its pages name no icon |
| `element.webp` | `https://github.com/element-hq/element-web/blob/45671bc88ffe82658619bc523458f3ae3a43bff0/apps/desktop/build/icon.png` |
| `ens.webp` | `https://app.ens.domains/favicon.svg` |
| `excalidraw.webp` | `bzz://bah5acgzab535od4slmqdqubxldhwqem26ofovaarkawxij3qyvvqmm24dx7q/apple-touch-icon.png` |
| `explore.webp` | Orivon Explore's own icon, `apps/explore/site/icon.svg` in orivon-ports |
| `fileverse.webp` | `https://fileverse.io/favicon.svg` |
| `fluux.webp` | `https://github.com/processone/fluux-messenger/blob/6ab4fa2c4d83c8d0fe3d390c824af2bf57c15f0e/apps/fluux/public/icon-192.png` |
| `freetube.webp` | `https://github.com/FreeTubeApp/FreeTube/blob/b23886b04d09fd0ee82f088a0d4075deb1785c3f/_icons/iconColor.png` |
| `gutenberg.webp` | Two letters of its name on a colour, drawn here: its pages name no icon |
| `hydra.webp` | Two letters of its name on a colour, drawn here: its pages name no icon |
| `ledgerwallet.webp` | `https://github.com/LedgerHQ/ledger-live/blob/abed962b08ca4b746f20192b28ce5b6c06a6c6a4/apps/ledger-live-desktop/build/icons/icon@256x256.png` |
| `loopdash.webp` | `ipfs://bafybeidh3dgdxemzbcitaej2i5cdbw6wily52kvto3rsvdgpjd7yqzslli/icon-512.png` |
| `mythos.webp` | Two letters of its name on a colour, drawn here: its pages name no icon |
| `ollama.webp` | `https://github.com/HelgeSverre/ollama-gui/blob/b79a7b8ca537037d1985c69109260ff540b88170/public/favicon/android-chrome-192x192.png` |
| `remix.webp` | `https://remix.ethereum.org/assets/img/remix-logo-blue.png` |
| `restfox.webp` | `https://github.com/flawiddsouza/Restfox/blob/e776d9e3685771e5c3884e55943fd4ca0ff36767/packages/ui/public/pwa-192x192.png` |
| `scorched.webp` | Two letters of its name on a colour, drawn here: its pages name no icon |
| `share.webp` | Orivon Share's own icon, `apps/share/page/icon.svg` in orivon-ports |
| `store.webp` | Orivon Store's own icon, from its site at `store.orivon.eth` |
| `strudel.webp` | `bzz://bah5acgzangiq7a7gibswrcdcla7njbmb7q6tg4jgwltfqkpg73ys5lkm6eca/icons/apple-icon-180.png` |
| `superproductivity.webp` | `https://github.com/super-productivity/super-productivity/blob/4db0e11236bc784d3184a9e252930b4bd53df823/src/assets/icons/icon-96x96.png` |
| `thelounge.webp` | `https://github.com/thelounge/thelounge/blob/14590bfda615b3f3ee0ee8301a404d79a8076743/client/public/img/logo-transparent-bg.svg` |
| `torsocks.webp` | `ipfs://bafybeif7mz4p66552pkmnr4kq7wvzfrpmktmjqzcmnag3i6lklgw3mwkru/orivon/torsocks-icon.svg` |
| `webtorrent.webp` | `https://github.com/webtorrent/webtorrent-desktop/blob/6c91af345d4bd62603d7063ea02a50394d64af0d/static/WebTorrent.png` |
| `wikipedia.webp` | Two letters of its name on a colour, drawn here: its pages name no icon |
| `zennotes.webp` | `https://github.com/ZenNotes/zennotes/blob/9e989aade4f01e14c69c641af7db964abc2f6c3f/apps/desktop/build/icon.png` |

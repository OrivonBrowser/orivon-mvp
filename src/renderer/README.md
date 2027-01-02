# `src/renderer/`: the browser chrome UI

**What lives here.** Eleven entries, plain vanilla-TS pages with no framework. Tied to Electron,
entirely.

| Entry | What it is |
|---|---|
| (top level) | The chrome view: `main.ts` starts the modules in [`chrome/`](chrome/) (tab strip, navigation, site badges, the toolbar cluster, the bookmarks bar; each a `ChromeModule`), and the tab drag helpers here (`tab-drag.ts`, the pointer-capture drag, and `native-tab-drag.ts`, the browser's own drag and drop that a native Wayland session uses), in its own `WebContentsView` above the active tab |
| [`chrome/`](chrome/) | The chrome view's features, one file each, and the three toolbar slots a feature puts a button in |
| [`newtab/`](newtab/) | The new-tab dashboard: ordinary content in a fresh tab's own view (`src/main/shell/tabs.ts`'s `createTab()`), not the chrome; its apps: [`home/`](newtab/home/README.md) |
| [`wallet-popover/`](wallet-popover/) | The wallet popover under the toolbar's Wallet button: the account, its addresses with a copy button each, what they hold and the last things it signed. Draws the view main sends and decides nothing |
| [`networks/`](networks/) | The Available networks popup: a card for each node Orivon runs on this computer, with its status, its switch and its figures |
| [`site-info/`](site-info/) | The per-site popup: connection row, the Loaded from block (which source loaded the page, the sources that failed first, and what comparing its files with a second source found), this site's switches and permission selects, its Web3 Score and site data pages, the Load from page (the one site's source and its second-source check, reached from that block), the Uses page (a switch for each standard code group the site holds, under a metered group the day's use against its daily limit with a box to change it, and the browser's choices for it with a Change link, reached from the main page's Uses row), and the tunnels page the address bar's tunnel button or the Uses page's Change opens, which lists the tunnel integration the person made active as a third tunnel beside Nym and the proxy, named with the site it came from |
| [`intro/`](intro/) | The welcome screen, a full-window view over the shell (`src/main/shell/intro-view.ts`) |
| [`overlay/`](overlay/) | The one page every overlay shows: the main menu, and a page per feature that shows Orivon HTML above the page (`src/main/overlays/`) |
| [`drop-catcher/`](drop-catcher/) | The empty transparent page of the view laid over a window's page while a tab is dragged (`src/main/shell/drop-catcher.ts`); its preload does the listening |
| [`split-frame/`](split-frame/) | The view behind the two panes of a split: the divider, and where a dragged tab would go |
| [`pages/`](pages/) | The shell's own pages, each a tab (`orivon://settings`, `history`, `downloads`, `bookmarks`, `import`, `about`, `tasks`, `profiles`, `private`, `extensions`, `report`, and a package's own at `orivon://integrations/GUI/<name>`, `pages/package-gui/`, whose header names the package and where it comes from, and over whose body the browser draws the package's own page from its bundle), on the tokens and controls in `pages/shared/`. `pages/shared/middle-click-guard.ts` is installed once by the chrome, the overlay page and the history and bookmarks pages, so a middle-click that acts does not paste the Linux selection into the focused field; it lives under `pages/` because a page in development reaches only `/pages/`, `/src/`, `/node_modules/` and `/@` paths of the dev server |

**What it depends on.** The chrome view on `src/preload/shell.ts`'s commands, typed by that file's
`OrivonShell` so a dropped command fails the typecheck, and `newtab/` on
`src/preload/newtab.ts`'s, degrading to plain markup outside a fresh tab. `pages/` depends on
`src/preload/internal.ts`'s one `request` and `onEvent` and holds no capability of its own: it is
served with a CSP that allows no network. `intro/` has no preload: it reports "Enter Orivon"
through its URL hash, which `intro-view.ts` watches. `pages/settings/web3sites/web3sites-model.ts` imports [`src/protocols/address.ts`](../protocols/address.ts)
for pure string work (showing `ipfs://<cid>` as an address), and `pages/shared/load-order-model.ts` and `load-order-rows.ts` import
[`src/protocols/resolution/load-order.ts`](../protocols/resolution/load-order.ts), plain data, to read and edit the load order, and [`record-type-words.ts`](../protocols/resolution/record-type-words.ts) to name a record type, whose names, text keys and reader checks are the data of [`src/standards/record-types/`](../standards/record-types/), which both read through its index (the JSON and a validator, no Node). `site-info/` imports
[`src/trust/home-line.ts`](../trust/home-line.ts), [`name-binding.ts`](../trust/name-binding.ts) and [`domain-binding.ts`](../trust/domain-binding.ts), and [`score-provider.ts`](../trust/score-provider.ts)'s `evaluationListsNames`, pure, to tell an evaluation that lists names it cannot read,
for the same kind of string work, naming the home a Web3site declares and saying why a judged level does not count at an address, and the same
`load-order.ts` for the words of a row and of what its check proves, so its Load from page points to the table by `LOAD_ORDER_PLACE` and names no place of its own. `web3-shield.ts` is the one place the chrome and the cards paint a shield or a mark (`paintMark` itself lives in [`pages/shared/mark-paint.ts`](pages/shared/mark-paint.ts), which `web3-shield.ts` re-exports, so a page reaches it from `pages/`; `pages/shared/integration-mark-view.ts` draws the mark of an integration for a row, an integration's page and a question; `pages/shared/provider-name-view.ts` draws a line that names a provider so that the qualifier of a name that passes for another's is a node a line never breaks (the question's badge, the confirmation sheet's asker and operation); a Web3 Score provider's look for a graded mark, and the chip for the mark it added, go through [`pages/shared/mark-look.ts`](pages/shared/mark-look.ts), which sets three custom properties, builds an icon with `createElementNS` and sets no other style), from the ids and the rule of [`src/trust/web3-mark.ts`](../trust/web3-mark.ts), and [`pages/shared/web3-marks.css`](pages/shared/web3-marks.css) is the one stylesheet that gives them their look: the chrome and `site-info/` import it by name, a page and the overlay take it through `pages/shared/controls.css`, and no other sheet declares a level colour or a rule of the mark. `site-info/`, `web3-shield.ts` and `overlay/question/rows.ts` import [`src/trust/warning-words.ts`](../trust/warning-words.ts), pure, for the words of a provider's warning and of the Security level, and for telling the red line a question leads its facts with. `pages/shared/provider-name-view.ts` imports [`src/trust/provider-name.ts`](../trust/provider-name.ts)'s `splitQualifier`, pure, to find the qualifier in a line that names a provider.
`pages/settings/controls/endpoint-list-model.ts` imports two pure files of [`protocols/servers/`](../protocols/servers/),
[`servers/server-address.ts`](../protocols/servers/server-address.ts) and
[`servers/endpoint-mask.ts`](../protocols/servers/endpoint-mask.ts), so the page checks and shows an
Ethereum server's address by the rule the settings store applies (`pages/settings/controls/README.md`).

**What it must never import.** `electron`, `node:*`, or anything under [`src/main/`](../main/).
This is a sandboxed renderer with no Node; reaching for it means the logic belongs in main.
Type-only imports from `src/main/shell/tabs.ts`, `src/main/browsing/bookmarks.ts`,
`src/main/settings/schema.ts` and `src/preload/shell.ts` are fine: `verbatimModuleSyntax` erases them.

**The chrome document never changes its own URL, not even the fragment.** Main refuses every
command from a sender whose URL is not exactly the chrome's (`src/main/shell/chrome-ipc.ts`'s
`isFromChrome`), so a hash change or `pushState` in the chrome would silence it.

## Design notes

**The chrome's height is kept in three places on purpose.** `CHROME_HEIGHT` in
[`../main/shell/window.ts`](../main/shell/window.ts), `style.css`, and `scripts/qa/smoke.mjs`'s own
copy to assert against. **Change one, change all three**, and re-run `npm run smoke`.

```
tab strip     36px   shares the row with the native window buttons; their reserved
                     inset is an approximation, not a measurement (open-questions.md A34)
toolbar       40px   -> 76px CHROME_TOP_ROWS, a profile with no bookmarks
bookmarks bar 28px   only when there is a bookmark -> 104px CHROME_HEIGHT
```

**The bookmarks bar makes the chrome two heights.** The row is hidden until the list is
non-empty, and hiding it is half the fix: main must shrink the view too (`window.ts`'s
`chromeHeight()`), or the row becomes a 28px band of empty chrome. `main.ts` sets
`data-bookmarks` on `<html>` from the same push. `smoke.mjs` asserts the two together
(`bookmarksBarMatches`), since either alone passes while the feature is visibly broken.

**Bookmarks are a real feature** (`docs/features.md`, ADR-0003): `src/main/browsing/bookmarks.ts`
holds and persists the tree of folders and pages, and this directory renders the bar items main sends
(when they change) and asks main to open, move, edit or remove, as the tab strip does for tabs.
The star, the folder menu, the edit bubble, the address suggestions and the downloads bubble are
overlays in [`overlay/`](overlay/), not chrome rows.

**Favicons arrive as `data:` URLs.** `src/main/browsing/favicon-fetch.ts` fetches, caps and re-encodes
them, so this view's CSP stays `img-src 'self' data:`; the renderer never fetches one itself.

**Icons are hand-drawn inline SVG**, no icon font or library (Rule 8;
[`ADR-0002`](../../docs/decisions/ADR-0002-capability-api-is-the-durable-asset.md)), with paths
matching `orivon-browser-v2` ported from lucide (ISC), credited in `icons.ts`. The `svg`/`path`/
`circle`/`rect`/`line` primitives live in `pages/shared/svg-primitives.ts` and `icons.ts`
re-exports them for the rest of this directory -- under `pages/` rather than here so a page's own
dev-mode request for them stays inside the one prefix route.ts serves an `orivon://` page's module
graph from. `pages/shared/icons.ts` builds the shell's own pages' icons (Settings' nav, History's
marks) on the same primitives, drawn for those pages rather than ported, except `gripIcon()`, lucide's `grip-vertical` (ISC). A control with no
behaviour yet ships `disabled` with an honest `title`, never omitted or silently clickable
(A32).

**One drag engine serves every vertical list on the shell's pages.** `pages/shared/drag-list.ts`
(`installListDrag`) owns the gesture: pointer events past a 5 px threshold, the drop
line, edge auto-scroll (the nearest box that scrolls, held while the pointer rests at an edge of what the window shows), a count badge, `body.dragging`, Escape, blur and `pointercancel` leaving everything in place, and the
click after a drop swallowed. The page owns what a row is, what moves and what a drop does, through the host
it passes: `rows`, `idOf`, `grab`, `drop`, and optionally a `handle` selector (a grip, `gripIcon()` with
`.drag-grip`; without it any press on a row outside a button, input or link starts a drag), `folder` and
`canEnter` for rows that take a drop inside, and `over` for targets outside the rows (the bookmarks page's
folder tree). `pages/shared/drop-target.ts` is the pure part: where the pointer lands (`dropAt`) and where
Alt+Up or Alt+Down sends the chosen rows (`nudgeIndex`). The bookmarks page is built on it.

`pages/shared/press-hold.ts` holds a page's redraws during a press, so no click is lost to one.

**The zoom chip sits at the right of the address pill, and is absent at the default level.** `main.ts` shows
`state.zoomPercent` when main sends one (`src/main/shell/window.ts`), and clicking it asks main to run the
`zoom.reset` command, so the chip and the keyboard reset one way.

**Visual reference only, never code:** `orivon-browser-v2` (the prior prototype at
`<prior-mvp>`) and `webtorrent-desktop` (ADR-0002). What is reused is v2's measured colours,
dimensions and icon shapes, not a line of its code.

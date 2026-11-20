# `src/main/shell/`: the window, and the views inside it

**What lives here.** `window.ts` composes the frameless `BaseWindow`: a chrome view on top, the
active tab's `WebContentsView` below, or the two panes of a split. A process holds any number of these
windows: `shell-services.ts` is what they share, and `window-registry.ts` is how a page's IPC finds the
window holding it. `window-frame.ts` is the native window itself and `window-options.ts` says how a new one
opens. `window.ts` is the composition; its parts are `window-layout.ts` (where the chrome and the page
area sit: the one place a page area is computed), `window-size-settle.ts` (lays the views out again after every size event, and again for a second after while the window's size keeps changing), `window-state.ts` (the `ShellState` push, and which
overlays a tab switch or a navigation dismisses), `window-panels.ts` (the permissions, site-info and wallet
popovers, and the extension popup's panel for the overlay host) and `shell-state-parts.ts` (the `ShellState` fields a feature adds; `state/update-offered.ts` is the one that lights the key icon's dot while the page in front has an update offer, `state/integration-wait.ts` the one that says what the page in front (or the name it is loading) has waited half a second on from a standard code, for the status chip, and `pre-partition.ts` stops a link or redirect into a cache-served address before it commits so the pinned files answer, `ADR-0056`, and stops a move to the shared session before it commits when the tab's session would send the address differently from it). `window-context.ts` is
the `{ window, services }` pair a hook or an overlay handler receives.
`tabs.ts` owns the tab collection, with `tab-state.ts` (the state a tab reports, plus what each
`TAB_SIGNALS` entry adds), `tab-navigation.ts`, `tab-open.ts` (every way a tab is created) and
`tab-panes.ts` (which views show where) as its parts; `tab-view.ts`, `tab-partition.ts`, `app-session.ts` (which session an allowed app runs in),
`app-tab-watch.ts`, `tab-log-lines.ts` (the log lines of a failed load and of a page that stops answering, with an address reduced to its origin; no `electron`), `tab-signals.ts`, `tab-types.ts`, `tab-factory.ts`, `tab-lifecycle.ts` and
`tab-parking.ts` are the per-tab view; `load-in-tab.ts` is the one test that opens an address in the tab's own view or in a view of the session it needs, shared by the address bar and a link followed inside a tab, and the step Back or Forward past the view's own list. `tab-outer-history.ts` (no `electron`) holds the pages of a tab's history that its view does not hold. `eth-gateway-redirect.ts` opens an ENS gateway address (`<name>.eth.limo`, `<name>.eth.link`) as the `.eth` name it stands for: the web-request handler, which shares the rule in `eth-gateway-rule.ts` (`gatewayRedirectFor`, `gatewayEntries`; no `electron`) with the tab hooks below. `tab-origin-liveness.ts` is `tab-view.ts`'s own per-origin
live-document counter. A local file's tab is always in a local-files session ([`../local-files/`](../local-files/)): `tab-partition.ts` routes it there, `tab-factory.ts`'s `localFile` makes it, and a tab that reached a file by history or a reload moves to the session it belongs in, on a 404 (`did-navigate`) or on the fence's -20 (`pre-partition.ts`'s `repartitionOnFileBlock`). `tab-order.ts` is where a tab sits in the strip, `tab-move.ts` moves one between windows keeping the
same page (and is where a dragged tab's cross-window target -- which window's strip, and where in it -- is
worked out from the tab centres `strip-centres.ts` reads off the target window's chrome page, shared by the actual move and by `tear-drag.ts`'s own mark), `tab-menu.ts` is its right-click
menu (and `context-menu.ts` the menu a page gets: `page-menu-items.ts` is where the extension host adds its items, `context-menu-groups.ts` holds one function per group, `context-menu-text.ts` cleans what a page controls before it reaches a label, `paste-and-go.ts` is the address bar's clipboard submit), and `window-actions.ts` is what the chrome's buttons and menus ask of their window (`press-stamps.ts` stamps a popup button's press with main's clock, so the click that follows is judged by it), and `chrome-actions.ts`
(with `actions/`) is where a chrome module's own call to main lands.
`attach-view.ts` is the one way a view goes into a window. `tab-drag-actions.ts` is what the chrome's tab drag asks of its window; `tear-drag.ts` is the floating preview a tab shows once torn out of its strip, and the mark it leaves on
whichever window's strip it is dragged over. Where a window cannot read the screen (a native Wayland session, `local-pointer.ts`) the browser's own drag and drop carries the tab instead: `native-tab-drag.ts` holds the drag in progress, `native-drag-plan.ts` is the pure rule for what a drop does, and `drop-catcher.ts` is the transparent view over a window's page while the drag lasts. Split view: `split-model.ts` is the arithmetic and the groups
of joined tabs, `split-controller.ts` plans which views show where, `pane-host.ts` puts them on screen in
that order, `split-frame.ts` is the view behind two panes, and `split-drop.ts` says where a dragged tab
would split the page. `intro-state.ts` and `intro-view.ts` are the welcome screen (`intro.json` also holds the version that last started on the profile, which What's new reads: `../info/`), and `new-tab-focus.ts` is where the keyboard goes after a new tab opens in front: the address bar, never the page (a window without the OS focus, or under the welcome screen, is left alone). The page takes the keyboard in that moment and a popup then open closes as a click away does, so the tunnel button's list, pressed then, waits for `TabManager.keyboard` (`KeyboardWaiters`) and opens once the keyboard has stopped moving. `shell-installers.ts` runs each feature directory's installer at start, and `sheet-backdrop.ts` paints the shell's surface colour behind a sheet over a tab with no background of its own. `tab-backing.ts` picks a view's pre-paint colour when a navigation starts, and `window-backing.ts` keeps the window behind the views in the shown tab's colour.
`first-window.ts` decides what a cold start opens (the window's last place, the addresses on the command line, a kiosk's page) and `home.ts` is what Home opens.
The rest answer what a page asks of its window: popups become tabs, HTML fullscreen, the
exclusive-access notices, the `beforeunload` Leave/Stay question, the external-link
and notification questions the permission gate asks, `orvint://GUI/` links (`install-gui-links.ts`), the right-click menu for tabs and the
chrome, and the plain Chrome User-Agent every page sees. `lock-navigation.ts` refuses every navigation
and popup on a view that must stay on the document it was created for: the chrome view and its
popups, whose privileged preload would follow any navigation, and
`../sessions/web-context-host.ts`'s isolated context, which
has no preload but is confined to one origin (ADR-0019). `shell-session.ts` names the one
Electron session every view that shows Orivon's own UI runs in, never a tab's.

**Views on the shell's own session, never a tab's.** The chrome view (`window.ts`), the intro
screen (`intro-view.ts`), the fullscreen/pointer-lock notice (`window-notice.ts`), the split
view's frame (`split-frame.ts`) every popover built by
[`../permissions/popover-view.ts`](../permissions/popover-view.ts) (permissions, site info) and
every overlay view ([`../overlays/`](../overlays/)) set `webPreferences.partition` to `shell-session.ts`'s `SHELL_PARTITION`. Internal pages
have their own session (ADR-0041). An ordinary tab, and the
new-tab dashboard (a tab that happens to navigate to `orivon-shell://renderer/newtab/index.html`), stay on
`session.defaultSession`; the Design notes below say why.

The bookmarks bar's main side is [`bookmarks-bar/`](bookmarks-bar/) (its own README): what the bar shows, the
folder menu, the right-click menu and what opens a bookmark. The bubble under the star, which names and files a
bookmark, and the sheet for "Bookmark all tabs", are [`bookmark-bubble/`](bookmark-bubble/) (its own README).

A tab is opened for an address that the person or a store of the browser's own names through `open-from-browser.ts`: a web
address is an ordinary tab, a local file goes through `TabOpener.openLocalFile` (which reads the binary's file-protocol
fuse on the first open of a run, `../local-files/README.md`), and typed text that names a file opens it in a new tab
(`navigateFromBrowser`). `open-beside.ts` is a new tab in front, in the window of the tab a question was asked in, for an address the browser chose itself (the missing-provider sheet's Explore search). It returns the tab's page, so the scope of a site's protocol can take the tab in before its first request. `scoped-links.ts` is what a link in a page of a site does while the site serves a scheme for the pages it opens: an address of that scheme opens beside the page, in the scope, and the page keeps its place. `redirect-capture.ts` is a tab in front, in the window the person is using, opened for a service's page to send the browser back to an address, taken from the tab's own navigation before it is requested (the ChatGPT sign-in, [`../standards/model-providers/`](../standards/model-providers/README.md)). `open-file-command.ts` is Open file (`Ctrl+O`). `local-file-navigation.ts` stops a page's own
navigation to a file and opens a file dropped on a web page as a local file.

The question panel: every question the browser puts to the person is asked through `question/ask-question.ts`'s
`askQuestion(target, spec, options)`, which resolves with the pressed button in the shape of Electron's message box.
`question/question-spec.ts` is the spec and the cleaning every string passes through (pure, no `electron`),
`question/question-overlay.ts` is the overlay and the map of questions main holds under random ids (it also decides a
`doublePress` button: one that answers only on a second press within 1,500 ms, armed after the guard and an arrival of the
pointer or the focus on it) and answers the switches of a spec's `choices` (a row each, off unless the spec says; the answer names the ids left on, and main keeps only ids it offered), a row may also carry an `amount` (a whole number the person may change before answering, with its bounds and the box's words; a row that gives `emptyWords` lets the box be left empty, starts it empty if it says so, and answers `null` for an empty box, which no other row takes): the panel reports a typed number to main, which keeps it only when the row's own bounds allow it and answers it in `amounts` by the row's id, and a press that names a row with no such number, or a value outside its bounds, answers nothing, and
`question/install-questions.ts` binds the ask to this process's windows. A row may carry a `risk` (the chip at its right edge: low, medium, high or severe, never green), a `tag` and a `fixed` flag (stated, not asked); a spec may carry a `badge` (the asker's Web3 Score beside the origin), up to four `facts` lines and an `options` list of which exactly one is picked (the answer names it). `doublePressWhenRisky` lists buttons that become double-press while a high or severe row is on, and `question/question-rows.ts` is the one place that reads that rule, so the page's hint and the overlay's check agree; the page only names a button. `question/question-test-hook.ts` lets the e2e build ask a spec directly. The panel is drawn in the window of the tab
the question belongs to, under the address pill with its top edge inside the toolbar; a background tab's question waits
for its tab, a kiosk draws it centred, and only a question asked when no shell window exists opens a native box. A caller
that must tell a question the person saw from one that ended unseen (no toolbar in time, tab or window gone) passes
`options.onShown`, called when the panel's page reports the question drawn (not at the show, which can come while the page is
still loading): the cancel result is the same for an Escape and for both.
`navigation-hold.ts` holds a tab's page where it is while a question about it is open (`holdNavigation`, nesting and
released once): `tab-view.ts` drops a main-frame navigation, a redirect and a `window.open` the page starts meanwhile, so
an answer cannot be given to a page that is no longer the one asked about. A change of address inside the document is
not a navigation and still works. `page-dialogs.ts` answers a page's own `alert`, `confirm` and `prompt` (it replaces the one handler
Electron keeps on a tab's internal dialog event for `alert` and `confirm`, and takes `prompt` from the tab's preload, which blocks on a send;
it replies once the person has answered in the panel, or with the dismissed default when the tab navigates; a closed tab is answered as dismissed while its frame is alive; a dead renderer, Electron's cancel event or a removed frame close the panel and send no answer, because the callback for a gone frame crashes the browser process), and `signals/crashed.ts` does not call a page blocked on one unresponsive.
`leaving-route.ts` stops a page of a routed app ([`../route/`](../route/)) that starts a navigation or a window toward an address outside the app's sessions and asks (`leaving-route-prompt.ts`) whether it goes through the person's proxy or directly: the tab moves into a temporary routed session (`repartitionView`), or the window opens as a tab in it. `install-site-sessions.ts` moves the open tabs of a website between the shared session and its own when its tunnel is turned on or off (`site-session-move.ts` decides which, `repartitionView` moves them), and `state/tunnel.ts` is the address bar's tunnel button mark. A tab can carry a tunnel choice of its own (`TabRecord.tunnelChoice`): `tab-tunnel-choice.ts` sets it (the profile is made ready, and a website the tab shows moves into the session the choice calls for), `tab-tunnel-facts.ts` (no Electron) notes the storage a visit leaves in a profile and reads the choices back for the routes and a report (counts only), `install-tab-tunnel.ts` tells `../route/tab-tunnel.ts` which tab a request belongs to, and `tab-tunnel-test-hook.ts` sets one in tests. `leave-page-prompt.ts` keeps a page that asks "Leave this page?" where it is while the panel asks, lets the next attempt
through after Leave, and runs again a navigation the shell started (`tab-navigation.ts` records it). `served-address.ts` loads an `ipfs:` link at the URL its protocol serves it at, and not
while the tab is held: a load from there is one the hold would never see.
The main menu under the toolbar's menu button: `menu-layout.ts` lists which commands it shows and in
what shape (the names and keys come from [`../shortcuts/`](../shortcuts/), so the menu cannot show a
key that does not work), and `menu-overlay.ts` is its `OverlayDef`, shown by the overlay host in
[`../overlays/`](../overlays/). A feature adds its entry to `MENU_LAYOUT` beside the entries it belongs
with; an entry is a command, a tick (`check`), a command with a note (`item`), the zoom row, or a
`submenu`. `theme-colors.ts` is the pre-paint background colour every view here that is attached
ahead of its own first paint needs (a fact more than one of them shares); `view-background-
test-hook.ts` is the e2e-only record of what each was actually set to.

**What it depends on.** `electron`; [`../../broker/`](../../broker/) (`policy/origin.ts`,
`grants/origin-hash.ts`, `broker-contracts.ts` types);
[`../../loader/electron/serve.ts`](../../loader/electron/serve.ts);
[`../../protocols/builtin.ts`](../../protocols/builtin.ts); and, inside `src/main/`,
[`../browsing/`](../browsing/), [`../local-files/`](../local-files/) (`partition.ts`, `local-partition.ts`, `file-fuse.ts`: which session a local file's tab runs in), [`../extensions/extension-popup-host.ts`](../extensions/extension-popup-host.ts) (`window-panels.ts` adopts its panel), [`../wallet/wallet-popover.ts`](../wallet/wallet-popover.ts) and [`../wallet/wallet-popover-source.ts`](../wallet/wallet-popover-source.ts) (`window-panels.ts` builds the wallet popover from them), [`../ipc/`](../ipc/), [`../permissions/`](../permissions/),
[`../shortcuts/`](../shortcuts/) (the command table and the service the menu reads, and the command bus a window runs a chosen command through), [`../overlays/`](../overlays/) (the question panel is an overlay shown through the tab slots),
[`../dashboard/`](../dashboard/) (the dashboard choice and its service, and `widget-pages.ts`, which `question/ask-question.ts` reads so a widget's page, which is no tab, is never asked over the tab in front),
[`../consent/grant-prompt-origin.ts`](../consent/grant-prompt-origin.ts) (the origin line every
permission dialog shows), [`../consent/risk-scale.ts`](../consent/risk-scale.ts) (the four risk levels the question panel's chips and double press read), [`../consent/score-softening.ts`](../consent/score-softening.ts) (`shell-softening.ts` answers it from the shield's score, read for a tab that shows the site, preferring one whose document a plain HTTP server served or a web server over HTTPS sent, so that such a document decides, and the `consent.softenForLevel4` setting, and gives the same read's badge; `window-panels.ts` hands the site-info popover its reader), [`../sessions/`](../sessions/) (the two questions' types, and
`permission-gate.ts`'s notification store; `web-request-owner.ts` and `handler-while-needed.ts`, for `eth-gateway-redirect.ts`),
[`../dev/`](../dev/) (the developer-mode flag, the score-level override, the local resolvers), [`../route/outside-dns.ts`](../route/outside-dns.ts) (`isNameOutsideDns`, for the address classifier),
[`../verifier/`](../verifier/), the stores and services a window reads ([`../settings/`](../settings/),
[`../history/`](../history/), [`../zoom/`](../zoom/), [`../devtools/`](../devtools/),
[`../pages/`](../pages/), [`../launch/`](../launch/)), [`../os/`](../os/) (the launcher menu and the default-browser ask are installers and a window hook the shell runs), [`../self-update/`](../self-update/) (`shell-services.ts` builds the one update notice with `createBrowserUpdate`, and `shell-installers.ts` runs `installUpdateNotice`), [`../startup/`](../startup/) (the restore bar a window's hook offers, and the start-up plan the first window follows), plus the top-level `channels.ts` and `registry.ts`.

**What it must never import.** [`../../renderer/`](../../renderer/) code (the repo-wide rule).
Locally: [`tab-view.ts`](tab-view.ts), [`tab-types.ts`](tab-types.ts) and
[`tab-parking.ts`](tab-parking.ts), [`tab-partition.ts`](tab-partition.ts) and
[`tab-signals.ts`](tab-signals.ts) must never import [`tabs.ts`](tabs.ts): they are the per-tab view,
with no `TabManager` state to depend on.

**Durable or tied to Electron.** Tied to Electron throughout: every file here exists to drive
`BaseWindow`, `WebContentsView` or `dialog`.

**Owner stream.** `shell`, build step 1, **done**. Maintenance only.

## Design notes

**A tab drag where the screen is unknown is the browser's own drag and drop, with a catcher over each page.** On a native Wayland session a top-level window is told nothing of where it or the pointer is on the screen: Electron reports the global cursor at (0, 0), every window at one fixed place, and ignores the position asked for a window (a top-level window cannot choose its place there; popups are placed relative to their parent, and Electron 44 makes none of its windows a popup). `local-pointer.ts`'s `pointerIsLocal()` is the one switch; X11, Windows and macOS keep the pointer-capture drag. In an HTML drag the compositor draws the drag image anywhere, and each window sees `dragover` in its own coordinates, so a window marks the slot under the pointer before the drop (`docs/planning/wayland-window-placement.md` has the measurements). The drag carries one random nonce under one data type, never the tab's id or address, because a page under a drag is told the types it holds; a transparent `WebContentsView` over each window's page (`drop-catcher.ts`) takes the drag instead of the page, which sees no event at all. The catcher exists as a view only for the length of a drag; it is loaded when a press on a tab has moved 3 px and released after a minute unused. The chrome (`src/renderer/native-tab-drag.ts`) marks the slot in the strip the pointer is over, source strip included, and leaves the dragged tab as a gap. A drop reaches main as a report from the window that took it; `native-drag-plan.ts` decides: a strip reorders at the source and takes the tab in any other window; a split edge of the source's page splits; every other drop, and a drag that ends with nothing having taken it, opens a window of its own at the source's size, with no position; Escape changes nothing. Escape and a release over nothing look alike (`dragend` with no drop, `dropEffect` `none`); the only tell is a `keyup` Escape reaching the source 100 to 200 ms later, so a drop-less end waits 300 ms (provisional) for it. A Wayland drop needs one real pointer motion after the pointer entered the window, so a drop on a window the pointer just jumped into fails until it moves again. The browser starts a drag only when the pointer event that began it lies inside the chrome view, and a drag refused for that reason gets no `dragend` and leaves every later drag of the view refused too. So a press on a tab makes the chrome view twice the window's width and height for as long as the button is down (`window-layout.ts`'s `reachChrome`; its corner stays put, and it lies under the pages), which covers a quick flick down or to the right. The chrome page pins its root's width to the window's before main widens the view and lets it go once the view is back (`native-tab-drag.ts`), so the strip is not laid out again under the pointer and the pressed tab is the one dragged. The corner cannot move: the browser looks for the dragged element at the point where the press began, in the page's new layout, so a page shifted to stay in place has no tab there and no drag starts. While the pressed tab's pointer is outside the view, `tab-drag-blocked` (`styles/tabstrip.css`) turns dragging off for the whole chrome, so a flick out past the left or top edge does nothing until the pointer is back over it. The drop catcher is placed from the window's `chromeHeight`, not from the view's height. A drag the browser loses anyway is ended as cancelled at the chrome's next pointer event, and the tab stays where it was.

**`tab-view.ts`, `tab-partition.ts` and `tab-parking.ts` import each other.** Nothing in them runs
at module load across that cycle, so the order Node loads them in does not matter; keep it so, and
never use one of their exports at the top level of another.

**A tab's tunnel choice reaches every place that picks its session, through `partitionForTab`.** `tab-partition.ts` answers "which session does this address belong in, in this tab?" from the address and the tab's choice together; the typed address, the checks before a navigation commits and the swap after it, a wake, a popup, a restored tab and the move when a website's entry changes all ask it and none asks `partitionForTarget` for a tab. A new way of creating a tab passes the choice of the tab it comes from through `TabViewHost`, or the tab opens with none.

**An allowed app runs in the shared session when the verifier can hand its requests to the shell, and `app-session.ts` is the one place that says so.** `runsAsWebsite` is true for an origin the shell serves from a copy it keeps, that the verifier's server answers on its default port over https (`../verifier/shell-serves.ts`'s `isRelayable`), ; `hasOwnPartition` is every other cache-served origin. `partitionForTab` returns the app's own partition only for those, and for the rest the session a website at the address gets (the shared one, or the profile of its tunnel entry or its tab's choice), `../sessions/session-attribution.ts` expects the shared session for the others, and the block, the extensions' reach and the site-info popover ask the same predicates, so no reader decides it a second time. An app that runs as a website has a website's tunnel session and identity (the route code asks `hasOwnPartition` where it asks whether an origin is an app), and the tab's tunnel choice applies to it. `needsNoVerifierHost` is the other question asked of the same two facts: the verifier host may sleep for an installed app's tab only when the app is served from its pin in a partition of its own, so the tab of an app in the shared session keeps it awake. See [`ADR-0108`](../../../docs/decisions/ADR-0108-an-allowed-web3-site-runs-where-websites-run-and-its-kept-copy-is-served-there-through-the-verifier.md).

**A tab gains the app-tab flag before the app's first request, not after it commits.** The flag is fixed when a view is built, and a page without it runs without the routed `fetch`. An app in the shared session has the same partition as the website the tab was on, so `partitionChanged` says nothing moves; `pre-partition.ts` asks `appTabFlagGained` as well, stops the navigation and rebuilds the view in the same session (`repartitionView`), carrying the back and forward list and re-issuing the address with the referrer the initiating page would have sent (`tab-history.ts`'s `carryHistory`). It does so only for an app that runs as a website, and only for a navigation the page reported as submitting no form (`initiator-referrer.ts`'s `startedWithoutBody`): a re-issue is a GET, so a form's POST and a redirect, whose method is not visible, are let through and the view is rebuilt at `did-navigate`. Leaving an app for a website only drops the flag and still waits for `did-navigate`.

**The tunnel button reads a tab's choice twice, for the page and for the new tab.** `tunnel-look.ts` is the one place that turns "this page, in this tab, with this choice" (`pageTunnelLook`) or "the new tab with this choice" (`newTabTunnelLook`) into the button's look; the page's own state follows the tab's profile when the tab has a choice, and the new tab, which loads nothing, follows the choice or, with none, what the shared session will do for its next address. `tunnel-popover-tab.ts` decides, from the front tab's record and its session, whether the tunnels popup opens for the tab or for a site: it is the tab's for a new tab and for every website in a tab, with or without a choice; a page of the shell shows no website, so it has the new tab's look (the tab's choice, else the browser's, `state/tunnel.ts`) and a popup for the browser alone (`shellPageTabForTunnelPopover`), which main serves as the Browser-wide panel with no tab choice and no entry (`../permissions/`); the main process never reads a field the chrome sent, an installed app stays a site, and so does a page in a session an app or a temporary route made for it, which keeps that session's tunnel whatever the tab chose, and a page that cannot go through a tunnel. A tab whose first page has not committed has an empty address, so main reads the one its navigation leads to off its record (`TabRecord.inflightTarget`, which follows redirects; `openingAddressOf`, `addressOfFrontTab`): the press is read as the page it opens, so it gets the list the page will have once it has come, for a tab main opened itself. A popup a page opened is not read so: it shows an empty document the opener writes into until the website answers, so it has no button until its first page commits (`popup-with-opener.ts`: `TabRecord.popupWithOpener` keeps that it held its opener when it was adopted or began its first navigation, since the opening page can cut `opener` afterwards and keep writing; a link with a target opens its tab with none). The chrome's `tunnelByTab` and the press read the tab through the same arguments of `tabForTunnelPopover`. A blank page in a tab that is not the dashboard's, in whatever session (`TabState.blankPage`, a popup a page opened with no address or with its first page still to come, which the page writes into as freely as into its own), is no new tab: it gets no new-tab look and no button. With the tunnel settings unreadable both looks take the one tunnel every website takes then (`tabWebsitesTunnel` in `../route/tab-tunnel.ts`), a direct choice included.

**A tab's own state is a record and a list of signals, not a method on `TabManager`.** A feature that
needs per-tab state adds a field to `TabRecord` and `TabState`, and a `TabSignal` in
`tab-signals.ts` for what to watch on the `WebContents`; `tabClosing` in `tab-lifecycle.ts` tells it
when the tab ends and why. Each signal is a file under `signals/` (sound: `signals/audio.ts`); the
strip's order rules (pinned run first, a pair never split) live in `tab-order.ts`, and the things
done to one tab or to those around it in `tab-commands.ts`. `TabViewHost.services` and `runCommand` give code that runs on a view
(the context menu) the shared stores and the command bus.

**[`shell-session.ts`](shell-session.ts): the shell's own views never share a session with a
tab.** Chrome extensions load into `session.defaultSession`, the session every ordinary tab and
the dashboard use, and may act on `<all_urls>` there, so a privileged view on that session would
be reachable the same way. The dashboard is the one page of the shell on that session, and stays out
of their reach because no extension host pattern names the `orivon-shell:` scheme it loads from
(`../../broker/policy/extension-host-patterns.ts`). `SHELL_PARTITION` is `persist:` so a
privileged page may one day use `localStorage` without losing it; none does now.
`permission-gate.ts` and `verifier-subsystem.ts` cover the partition through
`app.on('session-created', ...)`, registered in `beforeReady` (`../subsystems.ts`), before
`createShellWindow` first creates it.

**[`shell-session.ts`](shell-session.ts) also names the renderer entries and where each is served.** A
built shell loads every entry from `orivon-shell://renderer/<path inside out/renderer>`, never from
`file:` (`renderer-entry.ts` builds the address; [`../pages/shell-scheme.ts`](../pages/shell-scheme.ts)
answers it). `SHELL_SESSION_ENTRIES` are served on `SHELL_PARTITION` with every file under `assets/`;
`DEFAULT_SESSION_ENTRIES` (the dashboard) on the default session, with only the files its own build
reaches, since a website shares that session. A page of the shell that is copied into another session
(a duplicated tab, a swap) does not carry its history entry: `tab-history.ts` drops entries on the
scheme, because no handler answers them there. `wireView` refuses a tab's navigation, frame or
redirect to the scheme.

**[`tabs.ts`](tabs.ts): a tab changes session by replacing its view.** Electron fixes a
partition at construction, so every path that can change a tab's origin swaps its
`WebContentsView` (`repartitionView()`), keeping the tab's id, position and active state:
`navigate()` for a typed URL, and `wireView()`'s `did-navigate` for a redirect, link, form or
script navigation (A108). `tab-view.ts`'s `partitionChanged` is the one comparison both use.
**Trap:** every handler `wireView()` attaches acts only while its view is `record.view`, so the
old view is retired only after `record.view` has moved on; retire it first and its
`'destroyed'` calls `forgetTab()` on a tab that is not closing (`tests/tabs.test.ts`). **Trap:**
the dashboard's dev-mode URL is a real `http(s)` address, so its own first `did-navigate` would
read as an origin change; the handler excludes the dashboard explicitly.

**Residual: `did-navigate` fires after commit**, so the new origin's page has rendered once in
the old partition and may already have read from it. Intercepting every cross-origin link before
commit would cost a fresh view each time. A swap within one
session (an origin newly registered as an app, an opener being cut, a typed address that flips the
app-tab flag) carries the back and forward list over with `NavigationHistory.restore`; a typed address
that has not committed loads after the pages up to the one being left.

**[`tab-outer-history.ts`](tab-outer-history.ts): a swap across partitions keeps the tab's history
outside the new view.** Electron restores a list only into a view that has loaded nothing, and a
returning parked view has, so the pages the new view does not hold stay on the tab record
(`TabRecord.outer`). Back past the view's first page and Forward past its last load the next of them
in a view of its own session (`load-in-tab.ts`'s `stepOutOfView`), in the tab's own view when that is
one, and that view then holds the page alone; a view's own list never holds a page of another session,
so no step loads a page in the wrong one. A new page ends what was ahead, as in any browser; the
toolbar, the page menu and the HTTPS warning read the joined list. A copied or restored tab carries
only its view's own list.

**The new-tab page is a page of the tab's history, and only a view made for it can show it.** A preload
is fixed when a view is made, so `tab-view.ts`'s `makeDashboardView` is the one maker and
`dashboardViews` remembers its views. `TabRecord.isDashboardTab` goes false when the tab shows anything
else and comes back when such a view commits that address again, or when a step moves the tab into a new
one (`stepOutOfView`). The address alone decides nothing: it is an http:// one in dev mode, and any other
view that reaches it is an ordinary page. A list carried to another view leaves the page out, because
Back would reach it there with no preload, and the page stays in the tab's outer history. A new tab Back returned to still holds the pages it was left
for, in its own session, so a tunnel chosen there moves them to the outer history (`moveListOutOfView`),
and a command that closes an empty new tab leaves this one open (`isEmptyNewTab`).

**One process, several windows: what is per window and what is shared.** Per window: the chrome view, the
`TabManager`, the popovers, the fullscreen and notice state, and the IPC handlers on the chrome view and the
popovers, which are registered on those views' own `ipc` so two windows never collide on a channel. Shared:
the `BookmarkStore` (built once and read once: a second read would replace the list with the file and drop a
change not yet flushed; its listeners return a removal each window runs when it closes), the `WindowRegistry`,
and the new-tab page's `ipcMain` channel, registered once. A closing window closes every view it made.
Destroying a window destroys only what is attached to it, so `TabManager.dispose()` closes the tabs' views
first: a background tab's view and every parked view are detached, and their renderers would outlive it.

**A tab's handlers read `record.host` when an event arrives**, never a host captured at wiring, so a tab that
moves to another window keeps them (`tests/tab-events.test.ts`). Every handler `wireView()` attaches acts only
while its view is the one the tab shows, and `repartitionView()` retires the old view only after `record.view`
has moved on: retire it first and its `'destroyed'` calls `forgetTab()` on a tab that is not closing.

**A joined pair stays whole.** A tab moved into the strip goes past a pair, not between its tabs
(`tab-order.ts`, also for a tab given by another window); a pair moves as one from the keyboard; and when
the tab beside a closed or departed one was in a split, `forgetTab()` lays the views out again so the
survivor has the whole area. A page holds the window in HTML fullscreen only while its tab is the one in
front, and a tab that closes or is left has no claim on it. `forgetTab()` takes the record out before it
closes the view, because closing announces its own end at once and that call must find nothing to do.

**[`tab-parking.ts`](tab-parking.ts): a view a tab leaves is parked, not closed.** A
page's `sessionStorage` lives in its view, not its partition (measured in Electron 44), and a browser tab keeps one
session-storage namespace for its life, so a fresh view would break an OIDC login that keeps its state there while the
provider has the tab, and a website's sign-in that keeps its challenge there while an app has the tab. An app's view is
parked under the app's partition, or under its origin when it runs in the shared session. A website's view in the shared
session is parked under one key for the tab (`site:`), so a tab holds at most one, and any website the tab next reaches in
the shared session gets it back, as websites in a tab already share one view while no swap lies between them. These are
closed instead: a local file's view (the shared local session holds every unrecorded file, so a parked
view would carry one file's history to the next), an internal page's, the new-tab page's while it shows that page (the view
built for it that has since loaded a website, which is where a typed address first goes, is kept as any website's is),
and a website view that still has an opener (parked, it would hand the link to the next page, which is what cutting
the opener is for). A returning parked view is left holding only the page it came back
to (`tab-history.ts`'s `settleOuterHistory`): the pages before it are the tab's outer history, and
the page the tab left for, which committed in the parked view, would otherwise load in its session.

**[`tab-origin-liveness.ts`](tab-origin-liveness.ts): how many live tabs sit at each origin is
tracked module-wide, not per `TabManager`.** Two windows' tabs on the same origin share one broker
origin table (`../../broker/broker-contracts.ts`'s `dropOrigin`), so a per-window count would let
one window's tab close tear down handles a tab in another window still holds. `tab-view.ts`'s
`wireView()` calls into it from the `did-navigate` and `'destroyed'` handlers, where a document's
count moves; both run unconditionally, ahead of the handlers' own `shown()` gate, because a
parked or background view's navigation changes this count
exactly as a visible one's does. `hasOpenDocument(origin)` answers whether any is counted, and it is already false when the broker is told the visit ended: the wallet reads that to tell a grant that ended with the site's last page from one the person removed.

**[`tabs.ts`](tabs.ts): `TabManager`'s `ctx`.** `ctx.broker` decides the `fetch()`-routing flag
at every `makeTabView` call (`ADR-0017`) and may be `undefined`, in which case the flag is never
set. `ctx.loader` is threaded through and read nowhere: the discovery trigger
([`../install/manifest-hint.ts`](../install/manifest-hint.ts)) installs through `ctx.installApp`.
Anything that does read `ctx.loader` must treat it as possibly absent, since `loaderSubsystem` is
not `critical`.

**[`popups.ts`](popups.ts): a popup keeps its opener's session, except into an isolated app.**
A popup that keeps `window.opener` is Chromium's own webContents, created in its opener's
partition, and moving it would sever `opener`, which a sign-in popup needs to report back. The
cost is an `ADR-0018` residual (A230): until its opener closes, an open-web page an app opens this
way runs in the app's session. It does not keep its opener when the opener's session would send
the address less tunnelled than the shared session would (not through the tunnel for an address that is, as a
direct profile or an app set to off does while the whole browser is on the tunnel): a sized
`window.open` to such an address then opens as a window of its own, and a popup that navigates
there moves, cutting `window.opener` (`site-routes.ts`'s `sessionRoutesLike`). The other direction is never allowed: a popup into an isolated
app from any other session opens as an ordinary tab in the app's own session, where its
pinned bundle is served (`ADR-0007`; an app that runs as a website is served in the shared session too, through the verifier). A popup's app-tab flag follows its own URL, not its
opener's. A window a page
opens without the person's own click or key press is refused before any of this, by the pop-up blocker
in [`../site-settings/`](../site-settings/) that `PopupHost.popupBlocked` asks. A window opened at an address
another program handles (`mailto:`, `magnet:`) is never opened: `PopupHost.openExternal` puts the same
question to the person that a click on a link to it raises, and a tab at that address would stay blank.

**What pages open by themselves is bounded across the process, not only per window.**
The window budget (20 a minute for the process, 5 a minute and a second apart for a tab) sends an
over-budget `new-window` open to a tab of the opener's window, and a window holds `MAX_TABS`
(`tab-limits.ts`), so a page that replicates into every window it is let open would otherwise reach
`MAX_TABS` times the windows. `pageOpenedTabs` counts the tabs and windows pages opened and that are
still open, in all (`MAX_PAGE_OPENED_TABS`, one window's worth) and per opener origin
(`MAX_PAGE_OPENED_TABS_PER_ORIGIN`), and a count at either bound denies the open before any tab,
window or question is made, as the pop-up blocker does. An open that follows the person's own click or
key press (`PopupHost.personInput`, read before the blocker spends it) and the tab a person's answer to
the leave question opens are never counted, nor is a tab the shell opens itself. A slot belongs to the
tab: when the shell swaps a tab's web contents (a move to another session, sleep), `install-page-tabs.ts`
carries the slot to the new one, so a page cannot free slots by navigating its tabs between sessions.

**A popup to the opener's own origin keeps its opener only from an app's page.** `PopupOpener.appTab` is false when the opener's view was built without the app-tab flag, which is a website's page at an origin that became an app after the page loaded (a first visit's page still open in another tab after Allow). Such a page shares its origin with the popup, so it would script the popup and use its grants: `routePopup` opens the popup as a tab of its own, as it does for another origin.

**`routePopup`'s `isApp` catches a gap `targetPartition === opener.partition` alone cannot see.**
A held grant alone puts no origin in its own partition (`ADR-0044`), and an app that runs as a website has none, so a granted,
network-served app, such an app and an ordinary site all commonly carry `partition: undefined` -- they
would otherwise look identical to the partition comparison above, adopting a popup from any site
straight into a granted app's own window with `window.opener` intact. `isApp` (`routePopup`'s own
arg, `popupTargetIsApp` in `tab-view.ts`) checks the thing the partition check cannot: a held
grant or cache-served status, regardless of what partition either side happens to be on. It only
fires across a real origin change -- an app opening a popup to itself is unaffected.

**The same `isApp` question is asked again on did-navigate, not only at `routePopup` time.**
`routePopup` only ever sees the URL window.open() was given; a same-origin popup that later moves
ITSELF (`w.location = ...`) into a different, granted or cache-served app never goes through
`routePopup` again. `tab-view.ts`'s did-navigate handler re-asks `popupTargetIsApp` of the
committed URL (`openerCutNeeded`), and rebuilds the view when it answers yes and the opener's own
origin differs -- even when the partition string is not actually changing (two granted,
network-served apps both carry `partition: undefined`, and so does an app that runs as a website), since a freshly built WebContents is the
only thing that drops `window.opener` at all. This is also the one case `keepsOpenerSession`
exempts: the opener link is exactly what must not survive here. The same cut applies when the popup stays on the origin it is in and its opener is a website's page of an app the shell now serves (`isWebsitePageOfApp`, the opener's view having no app-tab flag): that page shares the origin with the popup, so it would script a page that runs with the app's grants.

**[`leave-page-prompt.ts`](leave-page-prompt.ts): closing a tab never asks.** `closeTab()`
closes the webContents without running `beforeunload` (A231). A navigation does: Electron settles an unload from the
`will-prevent-unload` event and cannot be told later, so the page is kept, the question is asked in the panel, and Leave
lets the next attempt through. A navigation the page started is repeated by the person.

**[`user-agent.ts`](user-agent.ts): the string, not the brand list.** `navigator.userAgentData`
lists Chromium rather than Google Chrome, and Electron has no API to change it. Google's sign-in
hosts (`accounts.google.com`, `accounts.youtube.com`) reject that, so on those two hosts alone the
browser presents as Firefox, which has no `navigator.userAgentData` and sends no `Sec-CH-UA*`
headers: [`sign-in-identity-headers.ts`](sign-in-identity-headers.ts) rewrites the request headers,
[`sign-in-identity-tab.ts`](sign-in-identity-tab.ts) swaps `navigator.userAgent`, and
`../../preload/sign-in-identity.ts` deletes `navigator.userAgentData` at document start. The
preload runs in a tab's main frame only, so a sign-in page in another site's iframe keeps it.

**[`navigation-referrer.ts`](navigation-referrer.ts): a navigation moved to another session keeps its referrer, never more than Chromium sends.**
`pre-partition.ts` cancels a page's link, form or script navigation that would commit in the wrong session and loads the address
again there, which would drop the referrer. The top frame's preload ([`../../preload/navigation-source.ts`](../../preload/navigation-source.ts))
sends a note as each navigation begins: what started it (a link, a form or a script, with the `rel` and `referrerpolicy` of the
element) and the `<meta name="referrer">` values the document holds. [`initiator-referrer.ts`](initiator-referrer.ts) keeps the latest
note of each tab; [`page-referrer-policy.ts`](page-referrer-policy.ts) keeps the `Referrer-Policy` header of each document a tab loaded,
which no DOM property shows; and `navigation-referrer.ts` combines them in the order Chromium does (`rel="noreferrer"`, the link's
`referrerpolicy`, the document's policy) into the policy and address `loadURL` passes, which Chromium applies to the target as for any
navigation: the fragment and credentials stripped, the origin only where the policy says so. Whatever cannot be told sends none: a
redirect, whose redirecting response is not visible here, a frame that is not the top one, a response that was not seen (a service
worker's), a header and a tag that disagree, a link in a closed shadow root, a value with white space around it.

**[`attach-view.ts`](attach-view.ts): a view goes into a window through `attachShown`, never a bare `addChildView`.** On
Electron 44 (X11 and Wayland alike) a `WebContentsView` that left a window and is added back stays hidden: its page
reads `visibilityState` `hidden` and never runs `requestAnimationFrame`, though it is attached, sized and focused. It
shows once the window's children change again, which `attachShown` does by adding a marker `View` and taking it out in
the same turn. A pane put *below* a pane that is on screen is not helped by that: it shows when the pane above it is
hidden and shown again in a later turn, which `attachShown` does for the views it is given in `above`. A page that
commits a document in a split can hide the pane beside it about ten milliseconds later; `pane-host.ts` therefore asks
each pane's page whether it is `visible` shortly after a pane goes on screen or commits, and hides and shows the
panes beside one that is not. A tab that is not in front is taken out of the window, which is wanted: Electron then
reports its page `visible`, and `tab-visibility.ts` (below) tells the page it is hidden instead. Playwright keeps every page it drives visible, so no spec sees any of this: `scripts/probe-view-visibility.mjs`
reads it with a debugger on the main process only, and `tests/attach-sites.test.ts` fails for an `addChildView` outside
`attach-view.ts`.

**[`tab-visibility.ts`](tab-visibility.ts) tells each page whether the person can see it.** A tab that is not in
front is detached from its window ([`pane-host.ts`](pane-host.ts)), and Electron never reports a detached view
as hidden, so its page would read `visible` and run at full rate for ever. `PaneHost` announces every change
of what is on screen through `TabLifecycle.shownChanged` (a tab in front, or the other pane of a split, is
shown); the module adds the window's own state (minimized, hidden) and sends the answer on
`TAB_VISIBILITY_CHANNEL` once per change and again after each main-frame navigation commits, because a new
document starts out visible. The page's preload turns it into `document.visibilityState`
([`../../preload/page-visibility.ts`](../../preload/page-visibility.ts)); the decision is in the
[decision log](../../../docs/decisions/decision-log.md). Limits: subframes are not told, and Chromium's
own throttling is not what slows a hidden page, only the page backing off when it reads `hidden`.

**[`eth-gateway-redirect.ts`](eth-gateway-redirect.ts): a gateway address opens as the `.eth` name from the first load, through four hooks and two handlers, and so does what a page loads from one, except a frame.**
Setting `web3.ethGatewayRedirect` is on by default and applies at once; each hook asks `gatewayRedirectFor`, which answers
only while the setting is on and the verifier can load the name (`verifierServesName`), so with the light client off or unable
to start every gateway address opens as it is, except a developer-mode name or a test-build fixture, which the verifier serves without it. The hooks map the address before the load, so the tab's session, the fragment and the address
bar are those of the name from the start: `resolveTarget` in `tab-navigation.ts` (typed text, the dashboard box, paste-and-go, bookmarks,
Home), `TabFactory.content()` and `trusted()` (every new tab: middle clicks, links from other programs, startup pages, an
extension's `tabs.create`), `loadServedAddresses` in `served-address.ts` (a link followed inside a tab in an app's own session, which has no web-request owner, or inside a tab that must move to the name's session or app-tab
flag: `gatewayLinkTarget` in `load-in-tab.ts` answers only then,
and the link loads through the address bar's own session test), and
`windowOpenHandler` (a `target=_blank` link or `window.open` becomes a new tab or window, never a popup that loads the gateway in its
opener's session). The handler at order 5 on the default session's web-request owner, before HTTPS-only and extensions, catches what
the hooks leave to it: a link followed inside an ordinary tab (so a `location.replace`, a form's POST body and the referrer are kept), a server redirect to a gateway address (from a tab, or from a popup that keeps its opener), and back and
forward or a reload of a gateway entry saved while the setting was off. The same handler maps what a page loads from a gateway
address (a script, stylesheet, image, font, media file, `fetch` or XHR, or anything else that is not a frame, an
`<object>` or `<embed>`, a WebSocket, a ping or a report) through the same rule, since no hook sees a request a page makes; its filter names no
`types`, because the list Electron takes has no `other`, and `mapsResourceType` (`eth-gateway-embedded.ts`, pure) is the
test. A gateway answers every request with CORS headers (any origin, `GET, HEAD, OPTIONS, POST`) and the verifier sends
none, so a second handler, on `onHeadersReceived`, gives those five headers to the answer of a request the first one
moved and to no other `.eth` response: `MappedRequests` holds the ids of the moved requests (at most 1024; an id is dropped
at its final answer). Chromium keeps a request's id through the redirect and accepts the redirect hop, so a `fetch` of a
gateway address from a page of another origin reads the `.eth` content, as it read the gateway's
(`test/web3/e2e-eth-gateway-embedded.test.ts`). A restored tab and the copy of a sleeping tab map their
saved entries through `gatewayEntries` before the list is restored, since the view was built for the `.eth` name and can sit in a
session with no web-request owner. A fragment survives a server redirect (measured by
`test/web3/e2e-eth-gateway-redirect.test.ts`).
With the setting on a gateway address never commits, so the address bar and history show `ipfs://<name>.eth/...`; the omnibox's
"go to" row still shows the typed address. A link inside a tab that must move is loaded from `will-navigate`, which drops a
form's POST body and the referrer and makes a `location.replace` a new history entry, as for an `ipfs:` link. Limits: an
extension never sees the gateway address a person navigates to, since the redirect runs before extensions' request handlers and
the hooks map the address before any request exists, so a block an extension holds for an `eth.limo` host does not fire;
a `window.open` to a gateway address returns `null` and the new
tab has no opener, so a page that checks the handle or talks to the page it opened by `postMessage` does not work (an adopted
popup whose first address is the gateway itself never commits the redirect); the copy of a live tab keeps the gateway entries it
carried; a server redirect to a gateway address inside a cache-served app's own partition is not caught, since that
partition has no web-request owner; a name whose content Orivon
cannot load (Swarm, Arweave, not yet synced, unreachable) shows an error page, and turning the setting off is the way out;
data a site keeps under its gateway origin stays there and is not seen at the `.eth` name. Limits of what a page loads:
a frame (an iframe, or an `<object>` or `<embed>` holding a page) keeps loading through the gateway, unmapped, because a `.eth`
name sends `frame-ancestors 'self'` (`d-0190`) and a mapped frame would load nothing; a cross-origin request that needs a preflight (a header, content type or method outside
the simple ones) fails, because the preflight goes to the verifier, which answers `GET` and `HEAD` only; a page whose
`Content-Security-Policy` allows the gateway host and not the `.eth` one has the mapped request blocked, since Chromium
checks the policy again at the redirect; a cache-served app's own partition has no web-request owner, so what its pages
load from a gateway address is not mapped, as a navigation there is not caught either; and the first requests to a `.eth`
name that no tab has opened yet can fail (seen in the end-to-end run, with the mapping and with a direct `.eth` address). In this build Chromium's Local Network
Access does not stop a page on a public address from reaching the verifier on loopback, so mapped content loads in
ordinary web pages (measured with the page's origin marked public and the check enabled); a Chromium that enforces it
would gate those requests as it gates any reach to loopback.

**A link of a scope's site to its scheme opens a tab beside, so the site's own page is never the one that loads the scheme.** [`scoped-links.ts`](scoped-links.ts) hands a followed link
or a popup of a page of a site that serves a scheme on the fly to the offer of that site ([`../integrations/protocol-on-the-fly.ts`](../integrations/protocol-on-the-fly.ts)), which opens
the served address beside the page and puts the new tab in the scope in the turn it was made in. `loadServedAddresses` in [`served-address.ts`](served-address.ts) asks it first (the
fourth argument), and a popup asks it through the `openTab` wrapper of [`tab-view.ts`](tab-view.ts); both leave a link that no scope of the page's site serves to the ordinary path. The scope
holds tabs by their page's number, and a tab that commits a page that is not of the scheme leaves it.

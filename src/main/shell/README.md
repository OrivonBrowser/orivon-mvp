# `src/main/shell/`: the window, and the views inside it

**What lives here.** `window.ts` composes the frameless `BaseWindow`: a chrome view on top, the
active tab's `WebContentsView` below, or the two panes of a split. A process holds any number of
windows: `shell-services.ts` is what they share, and `window-registry.ts` is how a page's IPC finds the
window holding it. `window-frame.ts` is the native window itself and `window-options.ts` says how a new one
opens. `window.ts` is the composition; its parts are `window-layout.ts` (the one place a page
area is computed), `window-size-settle.ts` (lays the views out again at every size event, and for a second after it), `window-state.ts` (the `ShellState` push, and which
overlays a tab switch or a navigation dismisses), `window-panels.ts` (the permissions, site-info and wallet
popovers, and the extension popup's panel for the overlay host) and `shell-state-parts.ts` (the `ShellState` fields a feature adds; `state/update-offered.ts` is the one that lights the key icon's dot while the page in front has an update offer, `state/integration-wait.ts` the one that says what the page in front (or the name it is loading) has waited half a second on from a standard code, for the status chip, and `pre-partition.ts` stops a link or redirect into a cache-served address before it commits so the pinned files answer, `ADR-0056`, and stops a move to the shared session before it commits when the tab's session would send the address differently from it). `window-context.ts` is
the `{ window, services }` pair a hook or an overlay handler receives.
`tabs.ts` owns the tab collection, with `tab-state.ts` (the state a tab reports, plus what each
`TAB_SIGNALS` entry adds), `tab-navigation.ts`, `tab-open.ts` (every way a tab is created) and
`tab-panes.ts` (which views show where) as its parts; `tab-view.ts`, `tab-partition.ts` (`prepareTabPartition` makes a session ready for what runs in it), `tab-session.ts` (`tabSessionFor`: an address's session, ready, with no view), `app-session.ts` (which session an allowed app runs in),
`app-tab-watch.ts`, `tab-log-lines.ts` (the log lines of a failed load and of a page that stops answering, with an address reduced to its origin; no `electron`), `tab-signals.ts`, `tab-types.ts`, `tab-factory.ts`, `tab-lifecycle.ts` and
`tab-parking.ts` are the per-tab view; `load-in-tab.ts` is the one test that opens an address in the tab's own view or in a view of the session it needs, shared by the address bar and a link followed inside a tab, and the step Back or Forward past the view's own list. `tab-outer-history.ts` (no `electron`) holds the pages of a tab's history that its view does not hold. The tab hooks open a gateway address as the name it stands for through [`../name-gateways/`](../name-gateways/)'s rule. `tab-origin-liveness.ts` is `tab-view.ts`'s own per-origin
live-document counter. A local file's tab is always in a local-files session ([`../local-files/`](../local-files/)): `tab-partition.ts` routes it there, `tab-factory.ts`'s `localFile` makes it, and a tab that reached a file by history or a reload moves to the session it belongs in, on a 404 (`did-navigate`) or on the fence's -20 (`pre-partition.ts`'s `repartitionOnFileBlock`). `tab-order.ts` is where a tab sits in the strip, `tab-move.ts` moves one between windows keeping the
same page (and is where a dragged tab's cross-window target -- which window's strip, and where in it -- is
worked out from the tab centres `strip-centres.ts` reads off the target window's chrome page, shared by the actual move and by `tear-drag.ts`'s own mark), `tab-menu.ts` is its right-click
menu (and `context-menu.ts` the menu a page gets: `page-menu-items.ts` is where the extension host adds its items, `context-menu-groups.ts` holds one function per group, `context-menu-text.ts` cleans what a page controls before it reaches a label, `paste-and-go.ts` is the address bar's clipboard submit), and `window-actions.ts` is what the chrome's buttons and menus ask of their window (`press-stamps.ts` stamps a popup button's press with main's clock, so the click that follows is judged by it), and `chrome-actions.ts`
(with `actions/`) is where a chrome module's own call to main lands. `chrome-ipc.ts` is the chrome view's one command
channel (`registerShellIpc`): tab and toolbar commands, and what a menu, a split or a tab drag ask of the window; its
`act` carries a chrome module's own call to `chrome-actions.ts`. It registers on the chrome view's own `ipc`, so the
handler goes with the view and each window has its own, and it verifies `event.senderFrame` before doing anything,
because a webContents' handlers hear every frame in it: the chrome's top frame by identity, and a committed URL that
is the chrome's own, since a `WebFrameMain` reference kept past a navigation Electron re-points elsewhere would
otherwise still pass identity alone.
`attach-view.ts` is the one way a view goes into a window. `tab-drag-actions.ts` is what the chrome's tab drag asks of its window; `tear-drag.ts` is the floating preview a tab shows once torn out of its strip, and the mark it leaves on
whichever window's strip it is dragged over. Where a window cannot read the screen (a native Wayland session, `local-pointer.ts`) the browser's own drag and drop carries the tab instead: `native-tab-drag.ts` holds the drag in progress, `native-drag-plan.ts` is the pure rule for what a drop does, and `drop-catcher.ts` is the transparent view over a window's page while the drag lasts. Split view: `split-model.ts` is the arithmetic and the groups
of joined tabs, `split-controller.ts` plans which views show where, `pane-host.ts` puts them on screen in
that order, `split-frame.ts` is the view behind two panes, and `split-drop.ts` says where a dragged tab
would split the page. `intro-state.ts` and `intro-view.ts` are the welcome screen (`intro.json` also holds the version that last started on the profile, which What's new reads: `../info/`), and `new-tab-focus.ts` is where the keyboard goes after a new tab opens in front: the address bar, never the page (a window without the OS focus, or under the welcome screen, is left alone). The page takes the keyboard in that moment and a popup then open closes as a click away does, so the tunnel button's list, pressed then, waits for `TabManager.keyboard` (`KeyboardWaiters`) and opens once the keyboard has stopped moving. `shell-installers.ts` runs each feature directory's installer at start, `install-held-sources.ts` is the one call `index.ts` makes to hand the verifier the hold on a site whose broad grants were not confirmed for a server's files (the tabs showing it, the dialog caller of a tab, and the held code and account grants asked about again), and `sheet-backdrop.ts` paints the shell's surface colour behind a sheet over a tab with no background of its own. `tab-backing.ts` picks a view's pre-paint colour when a navigation starts, and `window-backing.ts` keeps the window behind the views in the shown tab's colour.
`first-window.ts` decides what a cold start opens (the window's last place, the addresses on the command line, a kiosk's page) and `home.ts` is what Home opens.
The rest answer what a page asks of its window: popups (`page-window/`), fullscreen, the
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
navigation to a file and opens a file dropped on a web page as a local file.

The question panel: every question the browser puts to the person is asked through `question/ask-question.ts`'s
`askQuestion(target, spec, options)`, which resolves with the pressed button in the shape of Electron's message box.
`question/question-spec.ts` is the spec and the cleaning every string passes through (pure, no `electron`),
`question/question-overlay.ts` is the overlay and the map of questions main holds under random ids (it also decides a
`doublePress` button: answered by a second press within 1,500 ms, once armed by an arrival on it) and answers the switches of a spec's `choices` (a row each, off unless the spec says; the answer names the ids left on, and main keeps only ids it offered), a row may also carry an `amount` (a whole number the person may change before answering, with its bounds and the box's words; a row that gives `emptyWords` lets the box be left empty, starts it empty if it says so, and answers `null` for an empty box, which no other row takes): the panel reports a typed number to main, which keeps it only when the row's own bounds allow it and answers it in `amounts` by the row's id, and a press that names a row with no such number, or a value outside its bounds, answers nothing, and
`question/install-questions.ts` binds the ask to this process's windows. A row may carry a `risk` (the chip at its right edge, never green), a `tag` and a `fixed` flag (stated, not asked); a spec may carry a `badge` (the asker's Web3 Score beside the origin), up to four `facts` lines and an `options` list of which exactly one is picked (the answer names it). `doublePressWhenRisky` lists buttons that become double-press while a high or severe row is on, and `question/question-rows.ts` is the one place that reads that rule, so the page's hint and the overlay's check agree; the page only names a button. `question/question-test-hook.ts` lets the e2e build ask a spec directly. The panel is drawn in the window of the tab
the question belongs to, under the address pill with its top edge inside the toolbar; a background tab's question waits
for its tab, a kiosk draws it centred, and only a question asked when no shell window exists opens a native box. A caller
that must tell a question the person saw from one that ended unseen (no toolbar in time, tab or window gone) passes
`options.onShown`, called when the panel's page reports the question drawn (not at the show, which can precede the page's load): the cancel result is the same for an Escape and for both. `options.follow` changes an open question's lines, list and switch (`QuestionChange`).
`navigation-hold.ts` holds a tab's page where it is while a question about it is open (`holdNavigation`, nesting and
released once): `tab-view.ts` drops a main-frame navigation, a redirect and a `window.open` the page starts meanwhile, so
an answer cannot be given to a page that is no longer the one asked about. A change of address inside the document is
not a navigation and still works. `page-dialogs.ts` answers a page's own `alert`, `confirm` and `prompt` (it replaces the one handler
Electron keeps on a tab's internal dialog event for `alert` and `confirm`, and takes `prompt` from the tab's preload, which blocks on a send;
it replies once the person has answered in the panel, or with the dismissed default when the tab navigates; a closed tab is answered as dismissed while its frame is alive; a dead renderer, Electron's cancel event or a removed frame close the panel and send no answer, because the callback for a gone frame crashes the browser process), and `signals/crashed.ts` does not call a page blocked on one unresponsive.
`leaving-route.ts` stops a page of a routed app ([`../route/`](../route/)) that starts a navigation or a window toward an address outside the app's sessions and asks (`leaving-route-prompt.ts`) whether it goes through the person's proxy or directly: the tab moves into a temporary routed session (`repartitionView`), or the window opens as a tab in it. `held-route.ts` says which tabs stay in a routed session they did not ask for by their own address (a popup a routed page opened, a website opened through an app's tunnel): what such a page goes on to and opens stays there, and what would leave (an address Orivon serves, one with a session of its own that is not routed) is asked about as above. `install-site-sessions.ts` moves the open tabs of a website between the shared session and its own when its tunnel is turned on or off (`site-session-move.ts` decides which, `repartitionView` moves them), and `state/tunnel.ts` is the address bar's tunnel button mark. A tab can carry a tunnel choice of its own (`TabRecord.tunnelChoice`): `tab-tunnel-choice.ts` sets it (the profile is made ready, and a website the tab shows moves into the session the choice calls for), `tab-tunnel-facts.ts` (no Electron) notes the storage a visit leaves in a profile and reads the choices back for the routes and a report (counts only), `install-tab-tunnel.ts` tells `../route/tab-tunnel.ts` which tab a request belongs to, and `tab-tunnel-test-hook.ts` sets one in tests. `leave-page-prompt.ts` keeps a page that asks "Leave this page?" where it is while the panel asks, lets the next attempt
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
[`../../protocols/address.ts`](../../protocols/address.ts); and, inside `src/main/`,
[`../browsing/`](../browsing/), [`../local-files/`](../local-files/) (`partition.ts`, `local-partition.ts`, `file-fuse.ts`: which session a local file's tab runs in), [`../extensions/extension-popup-host.ts`](../extensions/extension-popup-host.ts) (`window-panels.ts` adopts its panel), [`../wallet/wallet-popover.ts`](../wallet/wallet-popover.ts) and [`../wallet/wallet-popover-source.ts`](../wallet/wallet-popover-source.ts) (`window-panels.ts` builds the wallet popover from them), [`../name-gateways/`](../name-gateways/) (the gateway mapping's installer, and the address rule the tab hooks share), [`../permissions/`](../permissions/),
[`../shortcuts/`](../shortcuts/) (the command table and the service the menu reads, and the command bus a window runs a chosen command through), [`../overlays/`](../overlays/) (the question panel is an overlay shown through the tab slots),
[`../newtab/`](../newtab/) (the dashboard choice and its service, and `widget-pages.ts`, which `question/ask-question.ts` reads so a widget's page, which is no tab, is never asked over the tab in front),
[`../consent/grant-prompt-origin.ts`](../consent/grant-prompt-origin.ts) (the origin line every
permission dialog shows), [`../consent/risk-scale.ts`](../consent/risk-scale.ts) (the four risk levels the question panel's chips and double press read), [`../consent/score-softening.ts`](../consent/score-softening.ts) (`shell-softening.ts` answers it from the shield's score, read for a tab that shows the site, preferring one whose document a plain HTTP server served or a web server over HTTPS sent, so that such a document decides, and the `consent.softenForLevel4` setting, and gives the same read's badge; `window-panels.ts` hands the site-info popover its reader), [`../sessions/`](../sessions/) (the two questions' types, and
`permission-gate.ts`'s notification store, `web-request-owner.ts`),
[`../dev/`](../dev/) (the developer-mode flag, the score-level override, the local resolvers), [`../route/outside-dns.ts`](../route/outside-dns.ts) (`isNameOutsideDns`, for the address classifier),
[`../verifier/`](../verifier/) (and, for `install-held-sources.ts`, [`../install/dialog-caller.ts`](../install/dialog-caller.ts), [`../consent/code-grant-facts.ts`](../consent/code-grant-facts.ts) and the held grants of [`../wallet/`](../wallet/)), the stores and services a window reads ([`../settings/`](../settings/),
[`../history/`](../history/), [`../zoom/`](../zoom/), [`../devtools/`](../devtools/),
`../pages/`, `../launch/`), `../os/` (the launcher menu and the default-browser ask are installers and a window hook the shell runs), `../self-update/` (`shell-services.ts` builds the one update notice with `createBrowserUpdate`, and `shell-installers.ts` runs `installUpdateNotice`), `../session-restore/` (the restore bar a window's hook offers, and the start-up plan the first window follows), `../startup/` (the gate on web pages and the marks of a start), `../diagnostics/diagnostics-runner.ts` (`noteWindowSystemEnd`, which a window ended with no close calls so the next start words that end), plus the top-level `channels.ts` and `registry.ts`.

**What it must never import.** `../../renderer/` code (the repo-wide rule).
Locally: `tab-view.ts`, `tab-types.ts` and
`tab-parking.ts`, `tab-partition.ts` and
`tab-signals.ts` must never import `tabs.ts`: they are the per-tab view,
with no `TabManager` state to depend on. [`chrome-ipc.ts`](chrome-ipc.ts) imports nothing of
[`../../broker/`](../../broker/): every capability decision it carries arrives already resolved through
`TabManager`, `SiteInfoController` or `BookmarkStore`.

**Durable or tied to Electron.** Tied to Electron throughout: every file here exists to drive
`BaseWindow`, `WebContentsView` or `dialog`.

**Owner stream.** `shell`, build step 1, **done**. Maintenance only.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.

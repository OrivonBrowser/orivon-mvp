# `src/main/shell/`: why the code has its shape

This holds why the code here is shaped as it is, and is read only when changing a decision. What is in the directory is in [`README.md`](README.md).

**[`hidden-paint.ts`](hidden-paint.ts) makes the chrome page of a hidden window paint through a debugger's focus emulation, on purpose.** The launch's first window, and one that comes up behind, are created hidden and shown after their first paint (`ready-to-show`). A `WebContentsView` in a hidden `BaseWindow` does not paint on Windows, macOS or Linux: its page reads `visibilityState` `hidden`, `requestAnimationFrame` never runs and `ready-to-show` never comes, so without the hold every start waited for the fallback timer in [`window-frame.ts`](window-frame.ts), a second after the window was created. Measured on Electron 44 on each of the three systems, with a bare hidden window and no debugger on its page: `backgroundThrottling: false` (at creation or afterward), `setVisible` with a marker `View` added and removed (what `attach-view.ts` does for a view in a shown window) and `capturePage` (which fails there, for want of a display surface) change nothing, and `incrementCapturerCount` is gone from `WebContents`. Attaching the debugger and sending `Emulation.setFocusEmulationEnabled` makes the page visible, so it paints and `ready-to-show` follows within milliseconds of its load. A page driven by Playwright has that emulation already, which is why no spec saw the wait, and it is why the test launcher sets `ORIVON_TEST_NO_PAINT_HOLD`, which a test build reads and an ordinary build does not carry: the emulation is one flag on the page with no owner, so ending the hold switches off the driver's too (measured with the detach alone as well, and in either order; the omnibox specs saw the field lose focus). A package started with a debugging port holds like any other. The hold ends right after the window is shown (emulation off, then detach), so the page's focus follows the window as before, and the timer stays as the safety net for a page whose debugger another client holds. The window is still shown only after its first paint: the hold makes that paint happen sooner, never the show.

**A tab drag where the screen is unknown is the browser's own drag and drop, with a catcher over each page.** On a native Wayland session a top-level window is told nothing of where it or the pointer is on the screen: Electron reports the global cursor at (0, 0), every window at one fixed place, and ignores the position asked for a window (a top-level window cannot choose its place there; popups are placed relative to their parent, and Electron 44 makes none of its windows a popup). `local-pointer.ts`'s `pointerIsLocal()` is the one switch; X11, Windows and macOS keep the pointer-capture drag. In an HTML drag the compositor draws the drag image anywhere, and each window sees `dragover` in its own coordinates, so a window marks the slot under the pointer before the drop (`docs/planning/wayland-window-placement.md` has the measurements). The drag carries one random nonce under one data type, never the tab's id or address, because a page under a drag is told the types it holds; a transparent `WebContentsView` over each window's page (`drop-catcher.ts`) takes the drag instead of the page, which sees no event at all. The catcher exists as a view only for the length of a drag; it is loaded when a press on a tab has moved 3 px and released after a minute unused. The chrome (`src/renderer/native-tab-drag.ts`) marks the slot in the strip the pointer is over, source strip included, and leaves the dragged tab as a gap. A drop reaches main as a report from the window that took it; `native-drag-plan.ts` decides: a strip reorders at the source and takes the tab in any other window; a split edge of the source's page splits; every other drop, and a drag that ends with nothing having taken it, opens a window of its own at the source's size, with no position; Escape changes nothing. Escape and a release over nothing look alike (`dragend` with no drop, `dropEffect` `none`); the only tell is a `keyup` Escape reaching the source 100 to 200 ms later, so a drop-less end waits 300 ms (provisional) for it. A Wayland drop needs one real pointer motion after the pointer entered the window, so a drop on a window the pointer just jumped into fails until it moves again. The browser starts a drag only when the pointer event that began it lies inside the chrome view, and a drag refused for that reason gets no `dragend` and leaves every later drag of the view refused too. So a press on a tab makes the chrome view twice the window's width and height for as long as the button is down (`window-layout.ts`'s `reachChrome`; its corner stays put, and it lies under the pages), which covers a quick flick down or to the right. The chrome page pins its root's width to the window's before main widens the view and lets it go once the view is back (`native-tab-drag.ts`), so the strip is not laid out again under the pointer and the pressed tab is the one dragged. The corner cannot move: the browser looks for the dragged element at the point where the press began, in the page's new layout, so a page shifted to stay in place has no tab there and no drag starts. While the pressed tab's pointer is outside the view, `tab-drag-blocked` (`styles/tabstrip.css`) turns dragging off for the whole chrome, so a flick out past the left or top edge does nothing until the pointer is back over it. The drop catcher is placed from the window's `chromeHeight`, not from the view's height. A drag the browser loses anyway is ended as cancelled at the chrome's next pointer event, and the tab stays where it was.

**A tab gains the app-tab flag before the app's first request, not after it commits.** The flag is fixed when a view is built, and a page without it runs without the routed `fetch`. An app in the shared session has the same partition as the website the tab was on, so `partitionChanged` says nothing moves; `pre-partition.ts` asks `appTabFlagGained` as well, stops the navigation and rebuilds the view in the same session (`repartitionView`), carrying the back and forward list and re-issuing the address with the referrer the initiating page would have sent (`tab-history.ts`'s `carryHistory`). It does so only for an app that runs as a website, and only for a navigation the page reported as submitting no form (`initiator-referrer.ts`'s `startedWithoutBody`): a re-issue is a GET, so a form's POST and a redirect, whose method is not visible, are let through and the view is rebuilt at `did-navigate`. Leaving an app for a website only drops the flag and still waits for `did-navigate`.

**The names pages find coins under are asked for by each document as it starts, and no view is made again for them.** The list changes while tabs are open: a Crypto is added, removed or made
the default, and at a first start the wallet's own are added after the first tab is made. Fixed when a view is built, as the app-tab flag is, a new list would need every open view made again at its next navigation, before anyone knows whether that
navigation commits, and an address that answers 204, a download or a link to another program would cost the tab the page it shows. So the preload asks main for the list (`page-doors-list.ts`), synchronously,
because the page's first script must find the names and nothing asynchronous ends before it; main answers from memory. Measured on Linux on a busy computer, the call takes 2 ms of a load of
30 to 40 ms (median of 80 loads of a loopback page; 7 ms at the ninetieth percentile), and 8 ms for the first page of a cold start (median of 12; 59 ms at most), when the start keeps main busy.

**A page that has committed is loaded again in the view that suits it, and the second load sends the referrer the first one did.** A tab
moves to a view of another kind (an app's view to a website's, a website's to an app's once the site is let in) at `did-navigate`,
because the page that reached the new kind is only known once Chromium has committed it. Loading it again in the new view with no
referrer made `document.referrer` read empty, and a sign-in that checks the page it came from failed. What the first load sent is not worked out
again: [`page-referrer-policy.ts`](page-referrer-policy.ts) keeps the `Referer` header of each main-frame request as it left (after the page's policy and
after every handler that may change a header), and the swap hands that to `loadURL` (`referrerAlreadySent`,
[`navigation-referrer.ts`](navigation-referrer.ts)) under the browser's default policy when the default sends it again, and as the whole address when the page asked for more.
So the second load sends exactly what the first did, never more: a page that asked for none, or for the origin only, is read as it asked. A record is taken once,
by the commit it belongs to, so a commit that sent no request (a page the cache answered) is never given an earlier load's. A request the watch did not see
(a page a service worker answered, a session the watch does not cover) has none, and the load is sent without one. The referrer of a navigation the shell stops before it
commits is worked out from the initiating page instead (`initiator-referrer.ts`), since no request exists yet.

**The new view's list ends with the committed page, loaded last.** A restored entry of the back and forward list carries no referrer, only its address and
title (its saved state would carry a form's values and body). So when the swap has a referrer to send, the pages before the committed one are restored and the committed one is loaded after
them, with it (`carryHistory`, [`tab-history.ts`](tab-history.ts)); a page with pages after it keeps the whole list and reloads its entry, as it did.

**A page's sessionStorage goes with it to a view of the same origin, read from the old page and written into the new one before its first script.** In a browser a tab
holds one session-storage namespace for its life, so a page that wrote a value, was let in as an app and was loaded again finds the value. Electron builds a view with a
namespace of its own, so the value has to be carried. A website's view that the tab leaves is parked and returns with its own storage ([`tab-parking.ts`](tab-parking.ts));
the swap that gives a site the app flag has no such view to return to, since the app flag is fixed when a view is built. The old page's top-frame preload reads it and answers over IPC
(never the page's own world, which can replace what it reads), main holds it for the new view, and the new view's preload takes it synchronously as its document starts and writes it
([`session-storage-handoff.ts`](session-storage-handoff.ts), [`../../preload/session-storage-handoff.ts`](../../preload/session-storage-handoff.ts)).
What goes is what the page holds now, and what its document began with where the page has removed it since: the preload copies the storage as the document begins (after what an earlier swap carried
in, and not when it holds more than main takes), because the new page is the same document run again, and a page that reads a key and removes it, as a sign-in confirmation does with its challenge, would find nothing the
second time (`restoreConsumed`, [`session-storage-snapshot.ts`](session-storage-snapshot.ts)). A key the page wrote is carried, a value it changed is carried as it is now, and a key it removed is back.
Only the origin the page was read from receives it, once, and only in a view built for it, which alone asks (`--orivon-session-storage-carry`). A new view's preload also runs in the empty document the view starts with, before its page commits, when the frame has no address yet: that run takes nothing and does not end the hold, which the page that follows takes. A report past what Chromium keeps for an
origin (10 MiB, two bytes to a character) or of a shape no page makes is dropped whole, with a log line, never cut. A swap reads before it is made, so for the moment the page is asked (a few
milliseconds; `READ_TIMEOUT_MS` is its ceiling, *provisional*) the tab still shows the old view, and the swap is not made if the tab has moved on by then. A page that does not answer in time is swapped without its storage. Moved on means a new document: an address the page writes in place meanwhile is where the swap loads the page's own address. The old page also runs on for a moment after the swap, until it has left its document; where the swap loads the page's own address, the last address it writes then is loaded in the new view, once, when the old page has left or the new one has committed, whichever is first ([`page-moves.ts`](page-moves.ts)). Once, so a page that writes in a loop holds nothing back.
What is not carried: the storage of an origin other than the one the old page shows, which no page can read, and a page's that does not answer in time. Nor is it carried across a route boundary: a session is a route, so what a site stored in one was stored by a page that reached it that way, and showing it to a page that reached the site another way would link the two. It goes only where the session stays the same (a view rebuilt for the app flag), or between the website session the origin gets under the tab's choice and the app's own partition, in either direction (`storageMayCross`, [`session-storage-snapshot.ts`](session-storage-snapshot.ts); `storageMayCrossSwap`, [`tab-partition.ts`](tab-partition.ts)). A temporary routed session, a local file's session, and a swap between websites whose tunnel state differs (a site's tunnel turned on while its page loads) carry nothing. A page that still has an opener is not asked either: it runs, with that opener, for as long as the swap waits, and a swap that cuts an opener (a popup that returns to an app) must be made before its scripts do. A tunnel choice and a woken tab swap views without asking for it.

**An address typed into the tab that the page already shows is loaded again as a reload would be.** The first-visit answer that lets a site in reaches the new view
through the address bar's own path (`repartitionForTarget`, [`load-in-tab.ts`](load-in-tab.ts)), not through a commit, so that path carries the same two things: the
page's sessionStorage, and the referrer its load was sent (`referrerOfShownDocument`, kept at each commit, only for the address the page is at). Any other typed address is a new load of the person's and is sent none; a step
through history goes to a page the view no longer holds, and carries neither.

**A search the person typed shows its address while it loads, drawn as pending, and nothing of that address is claimed until the page commits.** The page of a name the person has not opened before waits for the name's proof (a few seconds, and up to the mount's 45 s when a light-client server stalls), and a search engine's page is one such name. The bar and the tab's title would keep the earlier page's address for all of it, so `navigateTab` ([`tab-navigation.ts`](tab-navigation.ts)) marks the record (`typedSearch`) when the address bar's path read the text as a search (the bar's own entry, a suggestion, the dashboard's search box, another program's hand-off), and [`tab-state.ts`](tab-state.ts) shows that address, as `ADDRESSES.displayUrl` words it, only while the search's own navigation is the one in flight. It ends where `inflightUrl` ends ([`inflight-url.ts`](inflight-url.ts): the commit, a failure, a stop, a same-document load of its address, or another navigation starting), when a view swap loads another address ([`tab-parking.ts`](tab-parking.ts)), and when the load never begins (the page refused to be left); a load of a frame of the page being left never shows it. **The page being left stays on screen, live, until the commit, under the pending address**: for the whole of the proof's wait the bar names a page the tab is not yet on, so the address is drawn as not loaded yet (the bar's dim tone for all of it, and a "Loading" note after it, [`address-display.ts`](../../renderer/chrome/address-display.ts)) beside the tab's spinner, and the page being left may repaint itself meanwhile, which is why nothing of the pending address is trusted: it is the address the person's own entry handed to `loadURL`, never one a page set. The state says the address is pending (`addressPending`); `url` stays the page the tab holds and `connection` reads none. Nothing acts on the page being left as if it were the pending address, and nothing presents it under the pending address's name: the chrome draws no Web3 Score mark, permissions key or site control for it (`hasSite`, [`../../renderer/chrome/context.ts`](../../renderer/chrome/context.ts)); the tunnel button is about the tab, as on a new tab, and opens the tab's list; and in main the bookmark (Mod+D, the star, Bookmark all tabs), Copy link, Email link, the QR sheet, the shortcut and the startup pages list take the tab as showing no address (`addressIsPending`, [`tab-address.ts`](tab-address.ts)). The chips that describe the live page still on screen (site access, sharing, pop-ups, files, passwords, zoom, reader) stay, since they are about it. The page of the engine's name still waits for its proof, as any name's does, and a site's page is never shown ahead of it. Text the bar's path did not read as a search (a typed address, a link, a redirect, a page's own navigation) keeps the bar at the committed page, since a bar that took a page-started address would be the classic spoof. A typed address is not made faster by this; the engine's name is not proven sooner either. A sign-in's pending address ([`signals/pending-address.ts`](signals/pending-address.ts)) is the other address the bar names ahead of a commit; it sets no `addressPending` yet, so the actions above still read the page it holds.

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
and any view, an app's too, that still has an opener (parked, it would hand the link to the next page, which is what cutting
the opener is for, and at an app's update it would stay alive on a blank page in the app's session). A returning parked view is left holding only the page it came back
to (`tab-history.ts`'s `settleOuterHistory`): the pages before it are the tab's outer history, and
the page the tab left for, which committed in the parked view, would otherwise load in its session.

**[`frame-chrome-object.ts`](frame-chrome-object.ts): the frames of a page get `chrome.loadTimes`, `chrome.csi` and
`chrome.app` from here.** Chromium gives them to every document and Electron's build does not. A tab's preload adds them to
the top frame before the page's first script and does not run in a frame, so the main process runs the same constant script
([`../../shared/chrome-object.ts`](../../shared/chrome-object.ts)) in each frame as its document commits. Turning the preload
on in frames instead would run every preload module in every frame (A400). Known limit: a frame's first inline script can run
ahead of the message.

**[`leave-page-prompt.ts`](leave-page-prompt.ts): a navigation is repeated, a close is not.** Electron settles an unload
from `will-prevent-unload` and cannot be told later, so a navigation is stopped and Leave lets the next attempt
through. Closing asks first: [`closing/`](closing/README.md).

**`routePopup`'s `isApp` catches a gap `targetPartition === opener.partition` alone cannot see.**
A held grant alone puts no origin in its own partition (`ADR-0044`), and an app that runs as a website has none, so a granted,
network-served app, such an app and an ordinary site all commonly carry `partition: undefined` -- they
would otherwise look identical to the partition comparison above, adopting a popup from any site
straight into a granted app's own window with `window.opener` intact. `isApp` (`routePopup`'s own
arg, `popupTargetIsApp` in `tab-view.ts`) checks the thing the partition check cannot: a held
grant or cache-served status, regardless of what partition either side happens to be on. It only
fires across a real origin change -- an app opening a popup to itself is unaffected.

**[`pre-partition.ts`](pre-partition.ts): a posted form does not cross sessions.** When a site sends a form to an address
that opens in another session (an app with a session of its own, a website with its own tunnel setting), only the address
is loaded there, and the person is told the form was not sent. Its fields cannot be carried over, and sending them first
in the old session would reach the site by the wrong route.

**[`page-started-load.ts`](page-started-load.ts): a navigation moved to another session stays the page's in its cookies.**
The load from main has no initiator, so it would carry `SameSite=Strict` cookies for a page of another site. They are removed
from that one request and its redirects, by a header handler that is there only while the load is. The view swap itself puts it there
(`startedBy` of `repartitionView`), since a swap that waits for the old page's sessionStorage is made after the caller has returned. The same holds for a page's
navigation that has committed and is loaded again (`did-navigate`), for the load that follows the question about leaving a
routed app, and for an open the browser makes in place of the page.

**[`popups.ts`](popups.ts): a load a page starts stays Chromium's own where it can.** A `noopener` or `noreferrer` open
that stays in the opener's session is adopted like any popup (Chromium has already cut the link), so the address receives it
as the page's request and not as one the person typed: `SameSite` cookies and Fetch Metadata work. An open that must go to
another session is loaded by the browser instead, and then a form body that names a file is left out: this process would
read the file, and only Chromium can check that the page may.

[`DESIGN.md`](DESIGN.md) holds why the window code has its shape: the tab drag where the screen is unknown, the app-tab flag, and what a swap of views carries from the old page to the new.

**`tab-view.ts`, `tab-partition.ts` and `tab-parking.ts` import each other.** Nothing in them runs
at module load across that cycle, so the order Node loads them in does not matter; keep it so, and
never use one of their exports at the top level of another.

**A tab's tunnel choice reaches every place that picks its session, through `partitionForTab`.** `tab-partition.ts` answers "which session does this address belong in, in this tab?" from the address and the tab's choice together; the typed address, the checks before a navigation commits and the swap after it, a wake, a popup, a restored tab and the move when a website's entry changes all ask it and none asks `partitionForTarget` for a tab. A new way of creating a tab passes the choice of the tab it comes from through `TabViewHost`, or the tab opens with none.

**An allowed app runs in the shared session when the verifier can hand its requests to the shell, and `app-session.ts` is the one place that says so.** `runsAsWebsite` is true for an origin the shell serves from a copy it keeps, that the verifier's server answers on its default port over https (`../verifier/shell-serves.ts`'s `isRelayable`), ; `hasOwnPartition` is every other cache-served origin. `partitionForTab` returns the app's own partition only for those, and for the rest the session a website at the address gets (the shared one, or the profile of its tunnel entry or its tab's choice), `../sessions/session-attribution.ts` expects the shared session for the others, and the block, the extensions' reach and the site-info popover ask the same predicates, so no reader decides it a second time. An app that runs as a website has a website's tunnel session and identity (the route code asks `hasOwnPartition` where it asks whether an origin is an app), and the tab's tunnel choice applies to it. `needsNoVerifierHost` is the other question asked of the same two facts: the verifier host may sleep for an installed app's tab only when the app is served from its pin in a partition of its own, so the tab of an app in the shared session keeps it awake. See [`ADR-0108`](../../../docs/decisions/ADR-0108-an-allowed-web3-site-runs-where-websites-run-and-its-kept-copy-is-served-there-through-the-verifier.md).

**A tab gains the app-tab flag before the app's first request, not after it commits**, so the page runs with the routed `fetch`: [`DESIGN.md`](DESIGN.md) says how.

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

**[`tab-parking.ts`](tab-parking.ts): a view a tab leaves is parked, not closed.** A page's `sessionStorage` lives in its view, not its partition (measured in Electron 44), and a browser tab keeps one session-storage namespace for its life, so a fresh view would break a sign-in that keeps its state there while the provider has the tab. An app's view is parked under the app's partition, or under its origin when it runs in the shared session, and a website's view in the shared session under one key for the tab (`site:`). A local file's view, an internal page's and any view that still has an opener are closed instead: [`DESIGN.md`](DESIGN.md) says why. A returning parked view is left holding only the page it came back to (`tab-history.ts`'s `settleOuterHistory`): the pages before it are the tab's outer history, and the page the tab left for, which committed in the parked view, would otherwise load in its session.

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
cost is an `ADR-0018` residual (A230): an open-web page an app opens this way runs in the app's
session, and a popup of a routed page stays there after its opener is gone (`held-route.ts`). It does not keep its opener when the opener's session would send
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

**The same `isApp` question is asked again on did-navigate, not only at `routePopup` time.**
`routePopup` only ever sees the URL window.open() was given; a same-origin popup that later moves
ITSELF (`w.location = ...`) into a different, granted or cache-served app never goes through
`routePopup` again. `tab-view.ts`'s did-navigate handler re-asks `popupTargetIsApp` of the
committed URL (`openerCutNeeded`), and rebuilds the view when it answers yes and the opener's own
origin differs -- even when the partition string is not actually changing (two granted,
network-served apps both carry `partition: undefined`, and so does an app that runs as a website), since a freshly built WebContents is the
only thing that drops `window.opener` at all. This is also the one case `keepsOpenerSession`
exempts: the opener link is exactly what must not survive here. The same cut applies when the popup stays on the origin it is in and its opener is a website's page of an app the shell now serves (`isWebsitePageOfApp`, the opener's view having no app-tab flag): that page shares the origin with the popup, so it would script a page that runs with the app's grants.

**[`leave-page-prompt.ts`](leave-page-prompt.ts) (closing: [`closing/`](closing/README.md)) and [`frame-chrome-object.ts`](frame-chrome-object.ts) (a frame's `chrome`):** [`DESIGN.md`](DESIGN.md).

**[`user-agent.ts`](user-agent.ts): one identity, told to every host.** A tab says it is the Chromium it runs on: the string
here, and the brand list Electron gives `navigator.userAgentData` and `Sec-CH-UA`, which names Chromium and not Google Chrome.
No host is told anything else. A sign-in page compares what a browser says with what it is, and Google's
(`accounts.google.com`, `accounts.youtube.com`) refuses one whose parts disagree ("This browser or app may not be secure"):
measured in Electron 44, it takes Chromium's own identity as long as `window.chrome` has the members Chromium gives every
page ([`frame-chrome-object.ts`](frame-chrome-object.ts)), and refuses the same browser without them, or presented as Firefox, a
current version included. An identity borrowed for one host also ages, and has the person's session renewed by one browser and
used by another. So a refusal is mended by finding what a page or a request shows here that Chromium shows otherwise, on every
host, and never by a string for the host that refuses. To ask Google, open its sign-in page in an Orivon nothing drives and give
an address nobody has: "Couldn't find this account" means the browser was taken. A browser driven by Playwright is refused whatever
it says it is, so no spec can ask; [`e2e-one-identity.test.ts`](../../../test/page/e2e-one-identity.test.ts) holds the rule.
[`e2e-chromium-parity.test.ts`](../../../test/page/e2e-chromium-parity.test.ts) holds the wider one: a page sees what a page in
Chromium of the same version sees, and each difference left is written down with its reason. What Electron leaves out of the
requests (the client hints of a document, all but one language) is added in [`install-browser-identity.ts`](install-browser-identity.ts).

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
reports its page `visible`, and `tab-visibility.ts` (below) tells the page it is hidden instead. Playwright keeps every page it drives visible, so no spec sees this: `scripts/qa/probe-view-visibility.mjs`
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

**A link of a scope's site to its scheme opens a tab beside, so the site's own page never loads the scheme.** [`scoped-links.ts`](scoped-links.ts) hands a followed link to the site's offer
([`../integrations/protocol-on-the-fly.ts`](../integrations/protocol-on-the-fly.ts)), which puts the new tab in the scope as it is made, under the rules of a window the page opens
(the pop-up blocker, and the share of `popups.ts` for an open no press led to). `loadServedAddresses` ([`served-address.ts`](served-address.ts)) asks it first; a popup asks through
the `openTab` wrapper of [`tab-view.ts`](tab-view.ts). A link no scope serves takes the ordinary path.

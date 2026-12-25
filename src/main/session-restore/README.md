# `src/main/session-restore/`: what was closed, what was open, and what a start opens

**What lives here.** The tabs and windows a person closed, kept so `Mod+Shift+T` can bring the last one back,
and the record of the windows that are open now, kept in `<userData>/session.json` so a later start can
continue from it. `tab-snapshot.ts` says what is written down about a tab (never a website open through an app's tunnel, which would come back outside it), `closed-stack.ts` and
`closed-tabs.ts` are the stack and what fills it, `reopen.ts` brings an entry back and words the menu hint,
`session-types.ts` and `session-store.ts` are the file and its one reader, `session-recorder.ts` and
`session-hook.ts` write the open windows down, and `restore.ts` and `open-snapshot.ts` open saved windows
and tabs again (`fillTabs`, `optionsFor`, `seedClosedStack`); `fuse-wait.ts` holds back a restore or a reopen
that contains a local file until the binary's file-protocol fuse has been read.

It also decides what a cold start opens and makes the offer that follows a crash. `startup-plan.ts` turns the start-up choice (`startup.mode`, `startup.pages`), the addresses on the command line (web addresses and local files) and the previous session into what the first window opens and which windows follow, and says whether any of it is a local file, so that the launch reads the binary's file-protocol fuse before the window exists (`planOpensLocalFile`), and says whether a start brings the saved session back (`startupRestoresSession`, which a restart offer elsewhere asks before it names a page). `startup-open.ts` carries that out (tabs, display-aware placement, taking reopened windows off the closed stack). `restore-offer.ts` and `restore-overlay.ts` are the bar that offers the last session back after a run that did not end cleanly, and the report of that crash ("Report the problem", from `../diagnostics/crash-lookup.ts`), which it also offers when nothing is left to restore; `startup-overlays.ts` wires it to the real displays.

**What it depends on.** `electron` (`session-hook.ts`, `startup-overlays.ts`, and `WebContents` in `tab-snapshot.ts`);
[`../shell/`](../shell/) (tabs, windows and hooks; `tab-lifecycle.ts`; `open-from-browser.ts`, which opens the command
line's addresses); [`../eth-gateway/eth-gateway-rule.ts`](../eth-gateway/eth-gateway-rule.ts) (the rule that maps a saved
gateway address); [`../startup/web-ready.ts`](../startup/web-ready.ts) (`reopen.ts` and `restore-overlay.ts` wait for web
pages to be let in; `../startup/` imports nothing from here); [`../storage/`](../storage/) (the debounced write);
[`../browsing/omnibox.ts`](../browsing/omnibox.ts) (the one rule for which addresses a tab may open);
[`../browsing/local-file-input.ts`](../browsing/local-file-input.ts);
[`../settings/address-checks.ts`](../settings/address-checks.ts) (the cap on the pages list);
[`../window-state/placement.ts`](../window-state/placement.ts) (where a saved window may open on the displays there are now);
[`../overlays/`](../overlays/) (the type of the restore bar); [`../diagnostics/`](../diagnostics/) (`crash-lookup.ts`);
[`../tab-groups/`](../tab-groups/) and [`../memory-saver/`](../memory-saver/) (a saved window's groups and sleeping tabs);
[`../pages/internal-pages.ts`](../pages/internal-pages.ts); [`../route/temporary-routes.ts`](../route/temporary-routes.ts) (`isTemporaryRoutePartition`); [`../route/tab-tunnel.ts`](../route/tab-tunnel.ts)
(`isTabTunnelChoice`, the type of the choice a tab's snapshot carries); and
[`../local-files/file-fuse.ts`](../local-files/file-fuse.ts) with
[`../../broker/policy/origin.ts`](../../broker/policy/origin.ts) (`fuse-wait.ts`: a saved local file opens only once the
fuse is read, so a restore or a reopen that holds one waits for it).

**What it must never import.** [`../../renderer/`](../../renderer/) code, or anything that creates a window:
the launch hands it `openWindow`. Not `src/main/sessions/`, which is about what an Electron `Session` may do
and is unrelated.

**Owner stream.** `shell`.

**Electron dependence.** `session-hook.ts` (the quit event), `startup-overlays.ts` (the real displays) and the
`WebContents` read in `tab-snapshot.ts` are tied to it. The stack, the file format, the store, the recorder, the
plan and the restore calls take plain values and would outlive a change of the engine beneath them.

## Design notes

**An address written down is data, and is checked every time it is read.** The file is writable by anything
running as the person. `sanitizeSnapshot` applies the address bar's own rule (`sanitizeDirectUrl`) when a
tab is recorded, when the file is parsed and again when a tab is opened, and an internal page must be one
that exists. Nothing here opens a tab with the trusted path. A title is shown through the menu's text
escaping only.

**Only addresses and titles are kept.** A snapshot holds no form state and no scroll position: the back and
forward list is reduced to address and title before it leaves `tab-snapshot.ts`. A new-tab page, a private
start page, a `view-source:` page, a blob and `about:blank` are not recorded, because a tab would not open them.
A new-tab page is not recorded even when its tunnel button holds a choice: nothing has been loaded through the
tunnel yet, and a restart shows a new tab whose button says no tunnel is chosen. The choice is written
with the tab once it has navigated, and a restored tab starts with it.

**A window is built into the file when the file is written, not when it changes.** Windows and tabs change
many times a second while a page loads; the store asks the recorder for the current state at write time, and
a change that leaves the addresses, titles, pinned tabs and front tab as they were is not reported at all.
The write is throttled, not debounced. A page's first title at an address is written at once (the address
was written before the page had named itself); its later titles alone wait for the next other change or 30 s
(`TITLE_WRITE_DELAY_MS`), so a page that retitles itself twice a second (an unread count) does not rewrite the
file twice a second, and its title still reaches the disk. The file and its directory are flushed
to disk off the main thread (`writeFileAtomicAsync`).

**The last window closing keeps the session; a quit freezes all of it.** On Linux and Windows the last window
closing ends the browser, and by then its tabs are closed: the recorder saves the window in its `close`, with
its tabs alive, and from then on the file is left alone. A quit freezes every window first (the recorder's
listener runs ahead of the one that holds the quit while stores flush) and sets `clean`. A window closing
while others stay open leaves the session and goes on the closed stack instead. A last window emptied by closing
its last tab keeps that tab in the file, taken from the top of the closed stack. Where the browser stays open
without windows (macOS), a window opened later puts the last one on the closed stack.

**After a crash, the crashed run's windows stay in the file until they are restored or the browser quits.** They wait
on the closed stack (`seedClosedStack`), and the store writes them after the open windows (`carry`) while the
session is unclean, so a second crash before they are restored offers them again.

**A private session writes nothing.** Its store is a null store and `session.json` is not among the files a
private session copies. The closed stack is in memory in every case, so reopening works in a private window and
ends with the session.

**The command line is added to the choice, never replaced by it.** A person who clicked a link wants that page
in front; the restored or listed tabs stay behind it. A private session ignores the choice altogether: it is a
browser of its own, so it neither restores the last session nor is offered it.

**Both the list and the session file are data, and are read again at launch.** `startup.pages` is
re-validated line by line with the address bar's own rule (`parsePages`), and the session's tabs go through
`openSnapshot`, which checks each address once more. Nothing from either reaches the trusted opening path.

**The previous session's windows are on the closed stack already.** When the launch reopens them, or the bar's
Restore does, they are taken off it, so "Reopen closed tab" never offers the same windows twice.

**Restored tabs load at once.** This build has no deferred loading of background tabs, so a session of thirty
tabs loads thirty pages at start.

**The bar never takes focus and is answered with the mouse.** Main keeps the keys so a person typing is not
interrupted; the bar leaves by itself after thirty seconds.

**A reopened tab shows its old title until its page has one.** It is a tab signal (`restored-title.ts`), so the
strip reads the title at once and the page's own replaces it.

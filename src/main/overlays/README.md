# `src/main/overlays/`: Orivon HTML above the page

**What lives here.** The facility a feature uses to show a panel, bar or sheet over the tab area
without building a preload, a channel or a renderer entry of its own. One preload
([`../../preload/overlay.ts`](../../preload/overlay.ts)), one renderer entry
([`../../renderer/overlay/`](../../renderer/overlay/)) and one registry per side: a feature adds
an `OverlayDef` to [`overlays.ts`](overlays.ts) and a page to
`src/renderer/overlay/pages.ts`.

| File | Job |
|---|---|
| `overlay-types.ts` | `OverlayDef`, `OverlayHost`, placements and close reasons: the contract a feature writes against |
| `overlay-bounds.ts` | Pure geometry: where an overlay sits, and how tall it may be; `dockBounds` for the strip beside the page, the whole pane for a `pane` |
| `overlay-ipc.ts` | The one channel a page speaks on, with its sender check |
| `overlay-view.ts` | One `WebContentsView`: construction, background, navigation lock, focus |
| `overlay-host.ts` | Per window: when a view exists, where it sits, when it closes, where focus goes |
| `overlays.ts` | `OVERLAYS`, the registry of every feature's `OverlayDef` |
| `tab-slots.ts`, `install-tab-slots.ts` | `requestSlot`: which surface a tab shows in its three places, a sheet over the page, a prompt under the address pill and a cover over the page, so two sheets never stack and a question waits for its tab |

**Tied to Electron.** `overlay-view.ts` and `overlay-host.ts` import `electron` values;
`overlay-types.ts`, `overlay-bounds.ts` and `overlay-ipc.ts` need only its types. The types and
the geometry are the part that survives a change of shell.

**What it depends on.** `electron`, `../channels.ts`, `../shell/` (`renderer-entry.ts`, `context-menu.ts`,
`lock-navigation.ts`, `shell-session.ts`, `theme-colors.ts`, `view-background-test-hook.ts`,
`window-context.ts` and the `Bounds` type). `overlays.ts` imports each feature's definition; nothing else here does.

**What it must never import.** A feature. A feature imports `overlay-types.ts` and is listed in
`overlays.ts`; nothing in this directory reaches into one.

**Owner stream.** `shell`.

## Design notes

**A dock is sized by the window, never by its content.** `{ kind: 'dock' }` takes the strip of the window the
page area leaves free (`dockBounds`: the page area's x says which side), full height. The host ignores the page's
height reports for it and repositions it on every layout instead of closing it (`closeOn.layout: false`); the
handler's optional `moved` runs after each reposition, so a feature that lays something over the dock follows it.
A dock has square corners. The side panel is the one dock.

**A handler that lays a view of its own over its overlay is told when the overlay is put back on top, and where it is.** Whenever
an overlay of the window is shown or joins, `restack` attaches every open view again in layer order and calls each handler's
optional `restacked` right after its own view, so a view the handler attached (an Account's panel in the confirmation sheet)
stays right over it and under whatever the overlay after it draws. `OverlayWindow.viewBounds` gives the handler its own view's
bounds and its page's zoom factor as the window holds them, so a placement is worked out from what main owns and not from a
page's report, and `OverlayWindow.focusView` gives the keyboard back to the overlay's own page.

**A page that caps its own card is told the room by main, never by its own view.** A view is as tall as the content its page reports, up
to the room the window and the anchor leave it, so a page that capped its card at the height of its view would report that cap and never
grow: the size it reports would chase itself. `OverlayWindow.room` is the most height the view can have now (`height.max` cut to the
room, never under `height.min`), worked out from the window and the anchor alone; the question panel's handler sends it to its page when
it shows and again from `moved`, and the page bounds its card by it (`--q-room`). A card taller than that scrolls its words and keeps the
buttons that answer in view. The confirmation sheet does the same with `--cs-room`, which its own handler works out.

**An exact place is the feature's own rectangle.** `{ kind: 'exact', radius }` takes the rectangle `show` or `reanchor` was given, rounded
to pixels and as it is, and the radius is the view's corner radius (a dock and a pane have none). The host ignores the page's
height reports for it: the feature, which knows the text and the pane, decides the size. It is for an overlay that is placed
at a width its content measures, such as the link bubble ([`../link-status/`](../link-status/)). A rectangle of no size is a
view that is attached and shows nothing, and the view may reach past the window's edge, where it is clipped.

**A pane is the page area, and a cover lies under everything else.** `{ kind: 'pane' }` takes the pane of the tab in
front (`paneArea()`, else the whole tab area) exactly, but for the pixel column an opaque cover as wide as the window leaves uncovered
(see Design notes): the host ignores the page's height reports and repositions it
on every layout, and its corners are square, like a dock. `layer: 'cover'` puts a view under every bar, adopted panel
and popup: `restack()` attaches covers first, and a `never` overlay that joins the window when its page is ready does
so through `restack()` too, so a cover never lands over a sheet that was already up. A cover is not a popup: showing it
closes nothing, and `close()` and `closeOverlays()` leave it open. This is what keeps a page's `alert()` (the question
sheet), a sign-in sheet or a permission prompt visible over the loading screen: a page blocked on `alert()` never
reaches its document-ready event, so a screen that hid the sheet would hang the tab. `surface: 'page'` paints an
Orivon page's own colour (`INTERNAL_PAGE_BACKGROUND`, the `--wbg` of `surface.css`) and no card edge.

**A cover is outside the one-surface-at-a-time rule of the tab slots.** `requestSlot` with `slot: 'cover'` keeps at most
one cover per tab: a newer one ends the older with `replaced` and shows the same view again with the new payload, so
the address changes in place with no flicker. A cover shows whenever its tab is in front and is shown before the tab's
head ask, so it lies under it; a tab switch hides it and keeps it, as for the other slots. It never raises the sheet
backdrop, because it paints its own full surface, and `hasAsk` ignores it: a cover holds no answer, so closing the
tab's page never drops anything the person gave.

**Beside the overlays, the host closes two legacy panels, and restacks a third thing it never closes.** The permissions and site-info popovers
stay on `../permissions/popover-view.ts` and are handed to the host with `adopt`, so a tab switch, a
resize or the window closing dismisses them with every overlay, and showing a popup closes them.
`close()` with no name closes popups and adopted panels; `closeOverlays()` closes the popups alone,
for a panel that toggles itself straight after. `relayout()` closes an adopted panel every time, so
its `close` must be idempotent. `popupOpen()` counts an adopted panel that is open as a popup, so a
feature that must not open over one (the downloads peek) sees it.
An extension's open popup is adopted too, with a `close` that does nothing: each state push lifts it above the
bars, the side panel's guest and a new tab's view, and a tab the popup's own extension opens must not close it,
so the library closes it itself (`../extensions/extension-popup-host.ts`).

**A toggle leaves an overlay whose handler holds.** `holdsOnToggle()` true (the site prompt while it
asks a question) makes a toggle of that name do nothing: a button that shares the name (the
site-access chip opens the same overlay to review) must not end an unanswered question as a dismissal.

**A bar or a sheet belongs to the pane in front.** An `area` placement (the find bar, a sheet, a card) is laid
out in `paneArea()`, the pane of the tab in front when the window is split, so it sits over the page it is
about; a dock and an anchored popup keep the whole tab area.

**An anchored overlay follows its anchor.** `reanchor(name, anchor)` places an open overlay under the
control again and runs its `moved` hook. Asks shown through `tab-slots.ts` are placed again whenever
the chrome reports that the address pill moved (`slotAnchorsMoved`), so a prompt under the pill stays
under it through a resize.

**A warm view is hidden in place, never removed from its window.** A `WebContentsView` taken out of the window with
`removeChildView` and added back stays hidden on Electron 44 (X11 and Wayland alike): `document.visibilityState`
reads `hidden` with the view attached, focused and sized, `requestAnimationFrame` never fires, and the card is
blank from its second show on. `hide()` (`setVisible(false)`) and the next `attach` (`addChildView`, then
`setVisible(true)`) do not have that effect, so a view kept for the next show (`warm` or `resident`) stays a hidden child of its window
between shows; a `fresh` view, a warm one whose renderer died and a warm one whose renderer is given back after a
minute closed are removed before they are destroyed. A page that has a
debugger attached, which is every page under Playwright, reports itself visible after a removal all the same, so
only a launch with no debugger shows the defect; `test/window/e2e-menu-warm.test.ts` pins the cause (the closed menu is
still a child, hidden) instead, and the recipe for a real-pointer probe is in `docs/development/testing.md`. Every view put into a window goes through `../shell/attach-view.ts`, which shows a view that was removed and added back; a warm view is kept in place all the same, because a hidden child shows with no tree change at all.

**An overlay exactly as wide as the window can leave the chrome hidden, so a cover stops a pixel short.** Attaching an opaque view
exactly as wide as the window and above the chrome in the stack makes Chromium count the chrome view as covered: its page reads
`visibilityState: hidden`, `requestAnimationFrame` never fires, and every animation in it stops, the tab strip's loading spinner
included. The loading-screen cover is the one overlay that is that wide. It did it in a window that had been resized (a maximize, a
fullscreen, a `setBounds`), and in a window never resized when a question was shown over it (the first visit to an app asks while its
page still loads); a find bar or a popup shown over the cover turned the chrome hidden again, three or four times in a second, and in
some runs it stayed hidden for over a second. A transparent view, a view one pixel narrower, a view below the chrome in the stack and
a small view alone do not do it, and a view one pixel wider than the window, clipped at its edge, does. A sheet over the page, then
a find bar and a popup, in a resized window, left the chrome shown with no turn to hidden. So `boundsFor` leaves an opaque cover as wide as
the window one pixel column short of its right edge (`COVER_GAP`), where the tab's own colour shows (a `clear` cover, which
blocks input under a confirm sheet, keeps the full width, since a transparent view does not do it): with that gap a cover alone, a
question over it, and a bar and a popup over both, in a window resized or not, never turned the chrome hidden.

The first computation after an attach is the wrong one, and hiding and showing the view in one turn makes Chromium compute again;
hiding and showing the chrome view itself, or nudging the window's size, does not. The chrome page reports `hidden`
(`../../renderer/chrome/chrome-shown.ts`), and `../shell/actions/chrome-hidden.ts` answers, when the window is on screen and the
chrome is meant to be shown, by calling `OverlayHost.reshow()`, at most three times in two seconds. When the three were not enough it
sets one more for the end of that span, which runs only if the chrome page still reads hidden then. Each repair, the setting of
that last one and a chrome it still left hidden are lines of the log, which a bug report carries. With a cover and a panel over it,
the view shown again last decides: hiding and showing the panel after the cover leaves the chrome hidden however often it is done,
for as long as the cover is up, and hiding and showing the cover after the panel leaves it shown, so `reshow()` goes through the
overlays in the order they were shown but covers last. Showing the covers again at the end of `restack()` instead made it worse: the
chrome turned hidden more often, not less, so a bar or a popup shown over a cover is left to the gap and to the repair.
Playwright keeps every page visible, so a spec cannot see any of this; `test/window/e2e-chrome-shown.test.ts` launches the shell with
no driver on the pages, for a cover alone, a question over one and a bar and a popup over both, and fails when the chrome page turns
hidden at all.

**A page's stylesheet is imported by its page.** `import './<name>.css'` in the page module is
bundled into the overlay entry's one stylesheet, and every rule sits under
`body[data-overlay='<name>']`. `src/renderer/overlay/surface.css` paints the page's own surface with
the same colour main sets before the page loads (`../shell/theme-colors.ts`), so the two cannot
disagree about the theme; a change to one changes the other.

**The keys work inside an overlay without wiring.** `install-shortcuts.ts` puts the dispatcher on
every window view, and an attached overlay view is a child of its window, so the shortcut owner is
found the same way as for the chrome.

**A handler is told when its window is gone.** `closed('window-closed')` reaches only an overlay
that was open; `disposed` reaches every attached handler, so one that subscribed to a service that
outlives the window drops the subscription there.

**A handler can say a last word as it closes.** A warm view stays in the window, hidden, and its page is not told that it is: the web contents reports itself visible. What a handler `send`s from its `closed` hook reaches a page that is ready (the overlay is no longer open, but the hook is still running), so a page with a clock can stop it there. A page that is not ready yet is told nothing, and what is sent after the hook returns is dropped as before.

**An overlay is a view of its own, never a region of the chrome view.** The chrome view is exactly
as tall as the chrome and Electron honours a transparent view only inside a transparent window,
which the shell's is not; see [`../permissions/popover-view.ts`](../permissions/popover-view.ts).
The permissions and site-info popovers stay on that file.

**The host builds nothing until asked.** Every window would otherwise carry a hidden renderer
process nobody may open. `show` and `prewarm` build a view; a `fresh` overlay is destroyed on
close and a `warm` one keeps its view, and its last reported height, for the next show, but
destroys it after a minute closed (a prewarmed view never shown goes the same way). A `resident` one
keeps its view for the life of the window: the address bar's suggestions are typed into the moment
they open and never wait for a renderer to start.

**A page asks for its first show, and is told the rest.** The page calls `ready` once mounted and
the reply carries the show result that was waiting, so nothing is sent to a page that has no
listener yet. Later shows of a warm view arrive as a `show` message. Events sent through
`overlays.send` before `ready` is answered are held (up to 32) and travel in that reply, after
the show, so a page that starts afresh on a show never loses one.

**Security sits in `overlay-ipc.ts`.** The handler is registered on the view's own `webContents.ipc`
and answers only that view's main frame at the exact address main built. A view can reach only the
handler of the definition it was built from, because the port closes over the slot. A handler's
`request` is untrusted input from a page: it validates every field. A failure inside one is logged,
never returned. Why one shared preload is safe, and what a compromised overlay page can reach:
[`ADR-0048`](../../../docs/decisions/ADR-0048-orivon-s-own-overlays-share-one-host-and-one-preload-bridge.md).

**Focus.** A `take` overlay remembers what held focus, if it belongs to this window (its chrome or
the tab in front), and gives it back on close, except when the
person clicked into the page (`blur`, where the click already chose) or the tab changed (the new
active tab gets it). A `never` overlay hands focus straight back if a click gives it any, to what
this window holds now, but first tells its handler (`focused`, inside the focus event itself): the page it took the
keyboard from reports a blur a moment later, and only the handler can say that blur was the press on the overlay;
the chrome keeps the keys and drives it through `overlays.send`. A handler whose sheet must not show the page behind it a focus event asks the
host to give the keyboard to the window's chrome on close (`OverlayWindow.returnFocusToChrome`, while open). A `never`
overlay joins the window when its page says `ready`, not at show, because a view attached before its first
page commits takes the keyboard as it commits. A `take`
overlay shown in a window while another window of the app has focus does not take it. A `never` overlay that
shows a text box asks for the keyboard from its handler (`takeFocus`) on the first click into it, and from then
on behaves as `take` until it closes.

**Blur closes on the same mousedown that a re-click on the opener uses to ask again.** That click's
message reaches main after the blur, and a button held down delays it by as long as it was held. The
toolbar's menu button, and every toolbar button that toggles an overlay (the shared toolbar button's `presses`
option, named by the overlay), therefore announces its press (`press` command), main stamps it with its own clock,
and `toggle`'s `pressedAt` is that stamp: the toggle is the echo when the blur-close happened at or after
the press, however long the press lasted, and a fresh request when the close was earlier. The page's clock
is never compared with main's, which drift apart over a suspend. A toggle with no stamp (a key, or a toggle main
asked for itself) is the echo when it comes within 300 ms of a blur-close. The rule is
`isEchoOfClose` in [`../shell/press-stamps.ts`](../shell/press-stamps.ts), shared with the popups in
[`../permissions/`](../permissions/).

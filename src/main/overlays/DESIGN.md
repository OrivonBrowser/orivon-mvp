# Design notes: overlays

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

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

**An overlay is on screen once its page has drawn the show, never before.** `show` opens it (`isOpen` is true) and
places its view, but the view joins the window when the page sends its height with `drawn`, which the kit does after each
show: a card of the right size with its rows in it, and no empty one before. A view attached before its first page
commits would also take the keyboard as it commits. A view that has drawn once shows at once from then on. A page that
has drawn nothing for five seconds gets a new view, once, with the same show; the overlay stays open, since closing it
would answer a question nobody saw.

**A popup's page is built while the pointer rests on its button.** Starting a renderer and loading the page is nearly all
of what opening a popup takes: 110 to 160 ms on a quiet computer, twice that on a busy one. The chrome asks for `prewarm`
after the pointer has rested on a button for 60 ms, or when the keyboard reaches it
([`popup-button.ts`](../../renderer/chrome/popup-button.ts)), so the page is there by the click. The other ways cost memory all the
time: a hidden view kept for each popup is a renderer process each.

**An answer waits for the person to have seen what it answers.** A card with an Allow, a Share or a password ignores a
press for a moment after it is drawn, counted in main. A press inside the wait starts it over, and so does anything that
may leave the pointer over the card without the person having aimed there: a resize, or the window coming back in front
(`uncovered()`, told to each open overlay as `moved`).

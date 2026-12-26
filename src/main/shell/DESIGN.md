# `src/main/shell/`: why the code has its shape

This holds why the code here is shaped as it is, and is read only when changing a decision. What is in the directory is in [`README.md`](README.md).

**[`hidden-paint.ts`](hidden-paint.ts) makes the chrome page of a hidden window paint through a debugger's focus emulation, on purpose.** The launch's first window, and one that comes up behind, are created hidden and shown after their first paint (`ready-to-show`). A `WebContentsView` in a hidden `BaseWindow` does not paint on Windows, macOS or Linux: its page reads `visibilityState` `hidden`, `requestAnimationFrame` never runs and `ready-to-show` never comes, so without the hold every start waited for the fallback timer in [`window-frame.ts`](window-frame.ts), a second after the window was created. Measured on Electron 44 on each of the three systems, with a bare hidden window and no debugger on its page: `backgroundThrottling: false` (at creation or afterward), `setVisible` with a marker `View` added and removed (what `attach-view.ts` does for a view in a shown window) and `capturePage` (which fails there, for want of a display surface) change nothing, and `incrementCapturerCount` is gone from `WebContents`. Attaching the debugger and sending `Emulation.setFocusEmulationEnabled` makes the page visible, so it paints and `ready-to-show` follows within milliseconds of its load. A page driven by Playwright has that emulation already, which is why no spec saw the wait, and it is why the test launcher sets `ORIVON_TEST_NO_PAINT_HOLD`, which a test build reads and an ordinary build does not carry: the emulation is one flag on the page with no owner, so ending the hold switches off the driver's too (measured with the detach alone as well, and in either order; the omnibox specs saw the field lose focus). A package started with a debugging port holds like any other. The hold ends right after the window is shown (emulation off, then detach), so the page's focus follows the window as before, and the timer stays as the safety net for a page whose debugger another client holds. The window is still shown only after its first paint: the hold makes that paint happen sooner, never the show.

**A tab gains the app-tab flag before the app's first request, not after it commits.** The flag is fixed when a view is built, and a page without it runs without the routed `fetch`. An app in the shared session has the same partition as the website the tab was on, so `partitionChanged` says nothing moves; `pre-partition.ts` asks `appTabFlagGained` as well, stops the navigation and rebuilds the view in the same session (`repartitionView`), carrying the back and forward list and re-issuing the address with the referrer the initiating page would have sent (`tab-history.ts`'s `carryHistory`). It does so only for an app that runs as a website, and only for a navigation the page reported as submitting no form (`initiator-referrer.ts`'s `startedWithoutBody`): a re-issue is a GET, so a form's POST and a redirect, whose method is not visible, are let through and the view is rebuilt at `did-navigate`. Leaving an app for a website only drops the flag and still waits for `did-navigate`.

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
from that one request and its redirects, by a header handler that is there only while the load is. The same holds for a page's navigation that has committed and is loaded again (`did-navigate`), for the load that follows the question about leaving a routed app, and for a link or an open the browser loads in place of the page.

**[`popups.ts`](popups.ts): a load a page starts stays Chromium's own where it can.** A `noopener` or `noreferrer` open
that stays in the opener's session is adopted like any popup (Chromium has already cut the link), so the address receives it
as the page's request and not as one the person typed: `SameSite` cookies and Fetch Metadata work. An open that must go to
another session is loaded by the browser instead, and then a form body that names a file is left out: this process would
read the file, and only Chromium can check that the page may.

# `src/preload/surface/`: design

**A known remaining route: page code that itself evaluates a string an
extension supplies.** If a page exposes an eval gadget of its own -- a function that runs a
string an extension handed it, scheduled by a `setTimeout` the extension controls so the call
has no extension frame on its stack at the moment it runs -- that string executes as the page's
own code, correctly attributed, and `window.orivon` allows it. This is not a gap in the filter:
the code really is running as the page by the time it calls `window.orivon`, the same as any
other case where an extension changes what a page's own script does (ADR-0045's Consequences).
It is stated here because the sourceURL rule above closes a nearby, easily-confused route
(extension code claiming to BE the page) and this one is easy to mistake for the same thing.

**A function sent to the main world is strict there.** `executeInMainWorld` sends a function's text
alone, and a sloppy function can be reached by code it calls (`.caller`, a stack's `CallSite`), which
would hand page or extension code what the caller check wraps. So each installer says `'strict in the
page'` first in its body, which `scripts/build/bundles/strict-in-page-plugin.ts` turns into a
`'use strict'` the built text carries. A new installer says it too, and joins the list in
`tests/main-world-socket.test.ts`.

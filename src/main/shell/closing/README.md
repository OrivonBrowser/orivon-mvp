# `src/main/shell/closing/`: asking a page before its tab, window or browser closes

**What lives here.** `page-unload.ts` notes which pages the person pressed into and asks one page whether
it objects to being unloaded, without unloading it. `close-tabs.ts` is closing one or several tabs,
`ask-window.ts` every page of one window, and `quit-gate.ts` holds a window's `close` and the browser's
`before-quit` until the answers are in. `unsaved-pages-hook.ts` installs the gate with the first window.

**May depend on** `../` (the tab collection, the question). **Must never** keep a list of pages with
handlers, wake or load a tab to ask it, or make a system shutdown or a termination signal wait.

## Design notes

- **Only a page the person pressed into is asked.** Chromium lets a page raise "Leave?" only after that,
  but Electron grants a user activation itself on `close({ waitForBeforeUnload: true })`, so the rule is
  kept here: a mouse press, a touch or a typed key on the document now shown. A shortcut (Control+W
  itself among them) is no press. An untouched tab closes with no round trip.
- **The page is not destroyed by the question.** `-before-unload-fired`, Electron's own event, is
  prevented whatever the answer, so a window asks all its pages before anything is lost. A page with no
  handler would be closed at once, so each is given an empty one first. The event is not in Electron's
  types: `test/tabs/e2e-close-unsaved.test.ts` is what fails if an upgrade drops it.
- **A page that does not answer is asked about**, since a page the person worked in may be busy with that
  very work: "Leave" closes it. Chromium gives up on a handler first and says yes for it, which only the
  time it took gives away (`OWN_ANSWER_MS`); `ANSWER_LIMIT_MS` covers a renderer that never runs.
- **The gate's `before-quit` listener runs first** and the others check `quitHeld()`, so a quit that
  is called off has ended nothing: the session is not frozen, no child is stopped, and the next quit
  runs the same pass. One that is let through is not called off later: a page pressed into afterwards is not asked. A relaunch is registered only after the pages let go.
- **What is not asked**: a tab moved to another window or split, one put to sleep, a sleeping, crashed,
  new-tab or shell-page tab, a view parked behind a tab, and anything during a shutdown or after
  `SIGTERM`, `SIGINT` or `SIGHUP` (the handlers replace Electron's, and a second signal kills).
- A page's own `window.close()` is not one of these closes: Chromium asks it as it asks a navigation
  (`../leave-page-prompt.ts`), and after "Leave" the next attempt goes through.

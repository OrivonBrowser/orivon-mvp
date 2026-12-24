# ADR-0134: Closing a tab, a window or the browser asks a page with unsaved work

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** product
- **Decided by:** owner

## Decision
A close runs the page's `beforeunload`, and a page that objects stays until the person chooses Leave. Only a
page the person pressed into is asked. Nothing is kept or woken to be asked, and a system shutdown or a
termination signal never waits.

## Context
`closeTab()` destroyed the view without running `beforeunload`, so every editor lost unsaved work (A231).
Chrome asks. The cost must not be memory: no list of pages with handlers, no preload message.

## Alternatives considered
- **Keep closing without a question.** Lost: unsaved work goes silently.
- **Ask every page with a handler.** Electron grants a user activation on `close({ waitForBeforeUnload })`,
  so a page nobody touched could hold its tab open.
- **Close each page and reopen the ones closed when a later one says Stay.** A reopened page has lost the
  state the person wanted kept.
- **Close a page that does not answer in time.** A page busy saving or computing is the one with something
  to lose; one press on "Leave" closes a page that hangs for good.
- **Read the page's event listeners through the debugger.** An attached debugger per close, and it cannot
  say whether the handler objects.

## Reasoning
Electron's `-before-unload-fired` can be prevented, which answers "would this page object" and leaves it
alive; one primitive then serves a tab, a window and a quit.

## Consequences
The shell relies on an Electron event that is not in its types, covered by an end-to-end spec. The shell
takes `SIGTERM`, `SIGINT` and `SIGHUP` itself, to tell them from a quit the person asked for. A tab whose
page is asked leaves the strip a moment later than one that is not.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** an Electron upgrade that drops the event, or one that offers an asynchronous
  answer to `will-prevent-unload`.

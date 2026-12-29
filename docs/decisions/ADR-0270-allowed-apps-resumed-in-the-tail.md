# ADR-0270: An app that was allowed and not yet pinned is served again in the start's tail

- **Status:** proposed
- **Date:** 2026-12-21
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default (the goal, the first window about a second after the click on every start, is the owner's)
- **Builds on:** [ADR-0075](ADR-0075-a-published-app-is-let-in-when-allowed-and-each-file-is-checked-as-it-is-served.md) (an allowed app whose pin has not landed is served again after a restart, every file checked), [ADR-0115](ADR-0115-the-first-window-shows-before-web-content-may-load.md) (the slow tail runs beside the window and the gate on web pages opens when it ends)

## Decision

The app-install subsystem serves the apps that were allowed and whose pin never landed again in its `afterWindow`, not in its
`afterReady`. `afterReady` only builds the first-visit state and keeps the resume to run later; the tail runs it after the
loader's `afterWindow` (which serves the pinned apps again) and after the route's and the extensions' tails, and the gate on
web pages opens only when it has ended, so no tab is made for such an app before it is served. A start that resumed any app
says so in one log line, `[app-install] <N> allowed apps resumed in <X> ms`; one that resumed none says nothing.

## Context

The resume lists the `apps/` folder, tries to read a `pending.json` in each app folder one after another, parses each one
found, and serves each pending origin. In `afterReady` it ran before the first window was made, and every `afterReady` is
awaited before the window: on a profile with 46 installed apps the subsystem's `afterReady` took about 130 ms, against 4 ms
with none, all of it the resume. Nothing before the gate needs the result: a tab, a page, a link and a launch are behind the
gate or the end of the start, and the first-visit kinds are read only for a tab. It also ran before the route had settled the
sessions, which `src/main/startup/DESIGN.md` says no app session may.

## Alternatives considered

- **Leave it in `afterReady` and make the listing faster.** It narrows the wait and keeps it: the cost still grows with the
  number of apps, and the sessions are still unrouted when an app's is made.
- **Run it lazily at the first visit of each origin.** A restored tab for such an app would load as a website until its
  origin were served, and the question the person already answered would be asked again; the resume exists so that neither happens.

## Reasoning

The only reader that could need it earlier is the gate, and the gate waits for the tail by design. The two sets of origins
never overlap: the loader restores the origins that have a pin, and the resume drops a consent record that has a pin beside
it, so running the resume after the restore changes which origin is served by which step for none.

## Consequences

- The gate opens after the resume instead of the window: on a profile with many apps still waiting for their pin, a first page
  waits for that listing. The window does not.
- Anything published by `afterReady` that a resumed app needs (the broker, the loader, the name router's table) is already
  there; anything that read the resumed app's registration during `afterReady` would find none, and none does.

## Reversibility

- **Cost to reverse:** cheap (move one call back to `afterReady`).
- **What would make us revisit:** a start-up step before the first window that needs an allowed app to be registered.

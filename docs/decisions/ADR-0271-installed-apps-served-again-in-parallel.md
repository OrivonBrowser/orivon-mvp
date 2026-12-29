# ADR-0271: The installed apps are served again several at a time, and their superseded files are removed after the start

- **Status:** proposed
- **Date:** 2026-12-21
- **Type:** architecture
- **Decided by:** owner, for the goal that the window shows about one second after the click and web pages may load soon after; the pool's widths are *provisional* and the numbers below say what settles them
- **Builds on:** [ADR-0007](ADR-0007-cached-bundles-served-at-their-own-origin.md) (an installed app is served from its pin at a start), [ADR-0117](ADR-0117-an-installed-app-s-files-are-verified-before-its-first-answer-of-a-run-not-at-every-start.md) (a start proves the pin and the manifest, the rest of the tree before the first answer), [ADR-0012](ADR-0012-fetch-and-cache-precede-consent.md) (an install prunes nothing; the files of a superseded pin are removed later)

## Decision

The restore of the installed apps, the last step of the start's tail, serves the origins through a bounded pool: two at a time until the
first window is shown and six from then on. Each pin is read and parsed once, by the list the restore starts from (`listPinned`), and the
parsed pin is handed to the registration of its origin. One origin's failure ends that origin only; the results keep the order of the
list. An origin an install serves after the list was read is left as the install made it.

The files earlier pins left on disk are no longer removed inside the restore. They are removed as a task for the end of the start,
once per run, one app at a time, each under that app's origin queue (all the queues are entered at once, so a held one delays no
other app, and the task waits ten seconds at most for them). The task comes before the hashing of the installed apps' files. An app is skipped when its pin is no longer the
one the restore served or this run still answers for a file its pin dropped. The restore says what it cost in one line
(`[loader] N installed apps served again in X ms, at most W at a time`) and the prune, when it removed a file, in another
(`[loader] F superseded files removed, N installed apps checked, in X ms`). An origin still not served after ten seconds is named in the log.

## Context

On a profile with 46 installed apps the restore took 2488 ms of the tail, so web pages waited until 4.1 s though the window was up
at 2.06 s. An app costs about 52 ms, of which about 26 ms is the main thread's work: the rest is waiting on the disk and on the network
service (the session an app is served from is made synchronously, which sends the route a proxy to set, and the route's preparation
waits for it). Run one after the other, that waiting adds up; run several at once, it overlaps. The listing read every `pin.json`, then
the restore read and parsed each one a second time and the prune a third, and the prune walked every file of every app inside the
restore although a start never serves a superseded file.

## Alternatives considered

- **Unbounded `Promise.all`.** Rejected: the network service and the disk answer a few requests at a time, a hundred sessions made
  in one turn would stall the window's own first paint, and a pool is no more code than the fan-out it replaces.
- **A fixed width, with no distinction before the window.** Rejected for the first start of a run: until the window has painted, the main
  thread belongs to it. The width before the window is the one number to lower (to one) if the window's own time
  (`windowShown` minus `firstWindowCreated` in the start-up record) grows with the number of apps.
- **Pruning inside the restore, in parallel.** Rejected: it walks every file of every app for a result no page can see, and it is
  the one step that deletes.
- **Pruning at the next start's end without the queue.** Rejected: an install or an update of the same origin writes its new files
  before its pin lands, and a prune that read the older pin would delete them.

## Reasoning

Everything an origin touches is its own or read whole. The serving of one app does not depend on another's, so the order of the pool
is free; the sets that are announced to listeners (`servedOrigins`) are told after each registration and read whole, and the route
keeps its turns per session. A superseded file is never answered at a start (`retainedAssets` is empty at a start, and an answer
is for a file the pin declares), so the delay costs disk. A file this run still answers for (an update landed while the app was open)
is exactly what the skip keeps.

## Consequences

- The tail's last step shortens by about the number of apps over the width, until the shared parts (the main thread's own work) dominate.
- A run that ends before the task has reached an app leaves that app's superseded files; a later run that lasts longer removes them.
- `LoaderStorage` gains `listPinned`, and `resolveBundleAtStart` takes the pin it is to check.
- `whenMarked(name)` in the start-up marks' runner is a signal any step may wait on; the loader receives it as a promise and knows
  nothing of the marks.

## Reversibility

- **Cost to reverse:** cheap: the width is two constants and the prune is one entry in the list of the end of the start.
- **What would make us revisit:** a start-up record in which `windowShown` minus `firstWindowCreated` grows with the number of apps by more than 20 ms over a profile with none; a profile in which an app's files on disk grow without bound because starts end within the delay.

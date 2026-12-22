# `src/main/startup/`: the order of a start, and when web pages may load

**What lives here.** How a start of the browser runs: its order, its marks and its profile, and the gate on web pages.
What a start opens is [`../session-restore/`](../session-restore/)'s. `startup-domain.ts` answers the
Settings page's two questions about the pages list. `fatal-exit.ts` ends the process at an uncaught error, or at a critical failure of the start (`endStartAtCritical`), once what `record-fatal.ts` stops first (the crash record, the integration hosts) has settled. `start-failure.ts` words the dialog of a start that failed, which says the next start offers a report only when the restore bar of [`../session-restore/`](../session-restore/) will be there. `fetch-stack.ts` loads Node's `fetch`/`Response` implementation before any hook or window exists, so a debugger command cannot arrive in the middle of its lazy load. `startup-marks.ts` records named moments of a start in milliseconds since the operating system created the process, and defines the one line a start prints, cut to what the log keeps of a line, and the whole record a problem report carries; `startup-marks-runner.ts` is the process's one set of them on the real clock, imports no `electron`, and loads nothing but the log's line limit, so `../start.ts` may import it ahead of the lock; `whenMarked(name)` answers once a mark is recorded, at once when it already is. `web-ready.ts` is the gate on web pages: no tab, navigation or wake of a sleeping tab loads a page of the web until the start has routed every session, loaded every enabled extension and served every installed app again, and what asks earlier waits and runs, in order, when `index.ts` opens it (`deferUntilWebReady`), which happens only once every hold has settled or reached its bound (`holdWebContent`: the packages the build carries are one); the shell's own pages never wait. `web-ready-test-seam.ts` is its test-build hook. `window-first.ts` is the order of the end of a start: the boot starts the subsystems' `afterWindow` tail (`startTail`: the route's first read of the system's settings, the extensions, the installed apps served again) where `afterReady` ends and does not await it, the shell's services, stores and first window are made while it runs, the tail ends by opening the gate, and `endStart` fills the first window and only then answers a second launch. `after-window.ts` runs the wiring no first frame needs once the first window has shown (`createAfterWindow`): named steps, one to a turn of the event loop, web pages held until the last has run, and one `[startup]` line that says how many ran, how long they took and which took 20 ms or more. `after-start.ts` runs the work no first window needs once the start has ended (`afterStart`): the boot lists it, a timer that does not keep the process alive starts it three seconds later, and the tasks run one to a turn of the event loop.

A start that shows its window late fails a check (`docs/development/testing.md` section A slow start).

**Tied to Electron, partly.** Nothing here imports `electron`: the files take plain values and structural types, so they
run under plain vitest. `startup-marks-runner.ts` reads Electron's `process.getCreationTime()` and falls back to the
performance clock where it is absent. The gate in `web-ready.ts` is durable: it has no Electron in it, and what must wait calls it.

**What it depends on.** [`../browsing/omnibox.ts`](../browsing/omnibox.ts) (which addresses load),
[`../settings/address-checks.ts`](../settings/address-checks.ts),
[`../diagnostics/log-ring.ts`](../diagnostics/log-ring.ts) (the longest line the log keeps), and the types of
[`../pages/internal-ipc.ts`](../pages/internal-ipc.ts), [`../shell/window-registry.ts`](../shell/window-registry.ts) and
the top-level `registry.ts`.

**What it must never import.** [`../../renderer/`](../../renderer/) code, [`../session-restore/`](../session-restore/)
(which waits on the gate here, so the import runs one way), or anything that creates a window.

**Owner stream.** `shell`.

[`DESIGN.md`](DESIGN.md) holds why the gate is on making tabs and not on requests.

## Design notes

**The first window shows before any web page may load, and before the packages the build carries are added, with no tab when the plan fills it (an address given to the start is read at that filling, when a package's scheme is known).** A restored session or the
command line's addresses open once the gate does, and the session file is held until then (`SessionLog.hold`), so a start
that ends early keeps the previous session. A caller that needs the tab a deferred open makes waits for `webContentReady()`.

**A start can be profiled, and the profile ends with the start-up line.** `ORIVON_STARTUP_PROFILE=<file>` makes `startup-profile-runner.ts` (imported first by `../start.ts`, so its evaluation starts the profile before the other imports are evaluated) run V8's sampling profiler on the main process through `node:inspector` and write a `.cpuprofile` to that file when the start-up line prints, or after 20 s if it does not; with the variable unset it reads one variable and loads nothing. It works in a packaged build, and a failure is one `[orivon][startup-profile]` log line, never a failed start. `startup-profile.ts` is durable: the start and stop logic over an inspector, a file writer and a clock passed in. The runner is tied to Node's `node:inspector` and, for the profile's place on the start-up line's clock, to Electron's `process.getCreationTime()` (the performance clock stands in without it). The runner knows nothing of the marks and the marks know nothing of the profiler: `../start.ts` hands `stopStartupProfile` to `onStartupLine` in `startup-marks-runner.ts`. The sampling interval is fixed at 250 us rather than a setting, finer than V8's 1 ms so a function of a few milliseconds shows in a stretch of a few hundred, and a profiled start is slower than an unprofiled one. The file holds function names and the paths of Orivon's own files, which include the home folder's name, and goes only where the person who started Orivon asked. [`scripts/qa/startup-profile-summary.mjs`](../../../scripts/qa/startup-profile-summary.mjs) reads one in a terminal, over a window given in the start-up line's milliseconds (`docs/development/setup.md` section Profiling a start).

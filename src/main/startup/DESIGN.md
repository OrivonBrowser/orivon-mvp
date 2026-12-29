# `src/main/startup/`: why it has this shape

Read only when changing a decision here; [`README.md`](README.md) is the map.

**[`web-ready.ts`](web-ready.ts) gates the making of web tabs and navigations, not requests.** A hold on the sessions'
web requests cannot promise that a page loads routed and blocked. A handler registered during the hold is not in the
list a request already took, so a content blocker loaded after it would be skipped; a service worker's navigation never
reaches a web-request handler; and Orivon's own start-up fetches (the proxy script's) go through the same sessions and
would wait for what they are needed to finish. A view made before the default session holds its extensions would also
carry a copy of none. So every path from an address to a web page, [`../shell/tab-open.ts`](../shell/tab-open.ts) and
`navigateTab` first, calls `deferUntilWebReady`, and `makeTabView` in [`../shell/tab-view.ts`](../shell/tab-view.ts)
logs a tripwire line for a web view made while the gate is shut, which names a path the list missed.

**Work that web pages need and the window does not is a hold on the gate, not a step of the start.** `holdWebContent` takes a promise and a bound: `openWebContent` lets pages in once every hold has settled or reached its bound, never rejects, and logs one line for each hold that made pages wait. There are two holds, each at most 20 seconds (provisional): the installed integrations being put back (`../install/put-back-installed.ts`: their standards are defined and their principals registered) and the pass over the packages the build carries (`../preinstalled/DESIGN.md`), which waits for the first. Both run beside the first window, and a slow or stuck one cannot keep pages out for longer than its bound. What must never run early has its own wait with no bound: the start of an integration's host (`../integration-host/DESIGN.md`). A typed address, a search typed before an engine's package has landed among them, is read only once the gate opens (`navigateTab` defers before it classifies).

**A caller that needs the opened tab's id waits before it opens, not inside the opener.** `createTab` answers the
active tab's id when it defers, as it does at the tab limit, so a restored tab's pin, title and history would go to the
wrong tab. The reopen key and the restore bar wait first for that reason; any new caller of `openSnapshot` must too.

**A step before the window registers, publishes or is drawn; everything else follows it, one step to a turn.** The main thread is
also Chromium's UI thread: a page's load cannot start, nor its files be served, until the current turn returns, so work moved behind
the window in the same turn would still delay it. [`after-window.ts`](after-window.ts) is the list the boot fills and the first
window's `shown` callback starts; a window closed before it showed, or one that could not be made (`endStart`'s `noWindow`), starts it
too. What stays before the window is what a listener must be in place for (an installer that sees the first window's views, a change
that can come before the step would run), what the first frame draws, and what a host or a verifier reads once it starts. A step is in
the list only when nothing reads its result before web pages may load, or when what reads it waits:

- **The internal pages' table of domains.** The channel is registered where the pages start (`registerInternalIpc` takes the table as a
  promise), so a page that speaks early waits and is then checked again; the subscriptions that redraw open pages, and the watches that
  forget a choice when a grant ends, are made before the window. A change published before the table is built reaches no page that has
  read anything.
- **The rows of the installed extensions.** The extension registry stays the record; the registry of integrations gets its rows here.
- **The watch of the other profiles' files.** The Profiles page reads the list when it asks.

The steps are a hold on the web gate, bounded (`AFTER_WINDOW_WEB_WAIT_MS`), so a website never loads ahead of them and a step that hangs
cannot keep pages out for good.

**The window waits for its own first paint and nothing else; the pages wait for the tail.** The route's first read of the
system's settings and the loading of the extensions can take a good part of a second, and a window needs neither: its pages
are the shell's own, served by Orivon.
[`window-first.ts`](window-first.ts) is the order: the boot starts the tail (`startTail`) the moment `afterReady` has ended,
where it always ran, and does not await it; the shell's services, its stores and the first window are made while it runs; the
tail ends by opening the gate, which then waits for its holds (a critical failure of it ends the start with the error dialog and the gate never opens); and
`endStart` fills the first window once both the tail and the window exist, and only then answers a second launch, so it
never meets a window with no tabs or opens a second one. The gate therefore opens when the tail ends, not when the boot
reaches the window, and on a next start, where the pass that adds the packages has nothing to add and begins at once, that
can be before the window is made.

**`startTail` never rejects.** The end of the start awaits the tail some hundreds of milliseconds after the boot makes it, so
a rejection in between would be unhandled, and the process ends on one (`start.ts`). A throw no subsystem caught is therefore
a critical failure of the start, said and ended like one, and the promise settles with `stopped: true`.

**Why the tail may run beside the boot.** `runAfterWindow` runs the route and then the extensions, one after the other
(`runSerial`), and it yields only at an `await`. The stores begin to load as soon as the services exist, so their files are
read beside the wiring, and nothing between `startTail` and the first `await` of the boot (the stores' load) yields, so `createShellServices`, `attachExtensionShell` and the publishers all run before any step of the tail resumes:
the extensions are loaded after the shell is attached, exactly as when the tail ran after the window, and the extension host
accepts either order anyway (`whenShellServices` waits for a shell not yet attached, every other reach is `bridge?.`).
`ctx.routes.followSettings` runs after the stores load, so it can land before, between or after the steps of the route's first
pass. It is safe in each place: the route service starts from the settings file read before the store existed, so it applies
only a difference between that file and the store (none, unless the file changed within the start), through the events a later
change by the person fires and the controller already settles; the relay's switch and the Secure DNS choice likewise start
from the file; and the controller adopts every session when it is made (stopped at once while the whole browser is on the
tunnel, otherwise followed to the system's setting the mirror's set reaches), as it did for a session made after the gate.
Before this order the tail ended before `followSettings` (a difference was applied after the gate had opened) or began after
it; the order now only interleaves those two cases.

**The installed apps are served again as the tail's last step, and what reads them before then waits or never runs.** The loader's
`afterWindow` runs after the route's and the extensions' (list order in [`../subsystems.ts`](../subsystems.ts)), so every
session is routed before an app's session is prepared against its route, and the work that takes seconds on a profile with many
apps sits behind the window instead of in front of it. Until it ends an app is neither registered nor served, so anything that
asked "is this origin an app?" would answer "a website". What asks is a tab, a page, a link or a launch, and each is behind the
gate or the end of the start (`openWebContent` opens it only when the tail ends, a launch request is answered after
`endStart`); or it is one of the Settings domains that read or change the apps (`apps`, `route`, `privacy`, `sites`), which
answer only once the tail has ended, whatever web pages still wait for ([`../pages/after-start-tail.ts`](../pages/after-start-tail.ts), which also holds `integrations` and `packageGui` until the installed integrations are put back); or it reads the grants on
disk beside the live ones (the Settings lists, the watches of a grant change), as it does for an app not opened in this run. The
serving of an allowed app whose pin never landed is the resume (`../install/first-visit.ts`'s `resume`), the app-install
subsystem's `afterWindow`, listed after the loader's: it runs after the restore and after the route's and the extensions' tails,
so no app session is made before the sessions are routed, and never in front of the window (it lists every app folder's consent
record, which scales with the profile). It serves an origin that has no pin, which the restore does not list (a consent record
beside a pin is dropped, never served), so the two never serve one origin; a pin that lands for a resumed app when its download
ends serves it again as the pin it is. One line says what it cost: `[app-install] <N> allowed apps resumed in <X> ms`, absent
when none was resumed. Should an install serve a listed origin after the list was read, the restore leaves that
origin as the install made it, not as the older pin of the list ([`../../loader/electron/restore.ts`](../../loader/electron/restore.ts)).

**The restore serves several apps at once, and its order never matters.** [`restore.ts`](../../loader/electron/restore.ts) lists every pin
once (parsed there, handed on to each app's registration, never read again) and serves the origins through a bounded pool: two at a
time until the first window is shown, six after (`whenMarked('windowShown')` in
[`startup-marks-runner.ts`](startup-marks-runner.ts) is the signal, handed to the loader as a promise it knows nothing more of).
Two before the window, because an origin waits mostly on the disk and the network service, so a pair saves at most half of
that time and leaves the main thread to the window's first paint; the window's own cost with many apps is a number of the start-up record
(`windowShown` minus `firstWindowCreated`), which is how a width that costs the window is found. What each origin touches is its
own or read whole: its session and handler, its records on disk (one folder each), the maps of the loader and of the website
workers (keyed by origin), the route's turns (kept per session) and its front (one promise per identity, set before it is awaited),
the grant ledger's record, and the sets that listeners diff or announce (`servedOrigins`: each change is told synchronously and read
whole, the verifier host is sent the whole set with a count). The pins' rewrite ends before the restore starts, and no page, tab or
launch can begin an install of a listed app until the gate opens. So the apps may finish in any order; the results are reported in the
order of the list, and one origin's failure ends only that origin. The line `[loader] N installed apps served again in X ms, at
most W at a time` says what it cost, and counts only the apps that are served from their pin. No wait on an origin is bounded:
after ten seconds one line names the origins not served yet (`[loader] still serving again after 10 s: ...`), so a report shows
which one holds the gate on web pages.

**What waits for the end of the start, and why those.** A step that runs before `createShellWindow` delays the window directly, and
on Windows a few calls of the system cost tens of milliseconds each on the main thread. Measured on a hosted runner: the jump list's
`setUserTasks` 55 ms on every start and 98 ms on a first one, the history file's checkpoint after the retention prune 48 ms and the
`fsync` of the orphaned-partition cleanup's marker 58 ms, both on a first start. [`after-start.ts`](after-start.ts) holds the
tasks that need none of the window: the launcher entries (`../os/install-launcher-menu.ts` keeps only the process's id before the
window, which the taskbar groups by), the retention prune, the orphaned-partition cleanup, and the removal of the files earlier
builds left in the installed apps' folders. Each was read for an order it needs:

- The system keeps the jump list it was last given, and the dock menu is read at a click on the icon, so neither is needed before
  the window.
- The prune only forgets what is past the retention the person chose. The History page and the Settings count follow it through
  `history.changed`, and a start that ends within the delay prunes at the next one.
- The cleanup touches only partitions no app uses (an origin with a grant and no app on disk). It asks
  `isOriginServedFromCacheSync` what serving was restored this run: after the tail has ended that is the settled answer, where at the
  boot it raced the tail and leaned on the pin and folder checks beside it. An app installed between the cleanup's check and its
  `clearData` is as exposed as before, now with the person at the browser, but only a profile that has not yet run the cleanup and
  already holds grants has an app to lose: the marker is written once, and a new profile has no grants.
- The superseded files are deleted (`pruneRestoredApps`) after the apps are served, one app at a time, each under that app's own
  origin queue (every queue is entered at once, so a held one delays no other app) and skipped when its pin is no longer the one the restore served or the run still answers for a file the pin dropped.
  No start serves a superseded file (`retainedAssets` is empty at a start, and an answer is only for a file the pin declares), so
  the delay costs disk and nothing else, and an install or update of the same origin never has its new files deleted. The task is
  listed before the hashing of the installed apps' files (`verifyDeferredTrees`), since it only walks file names: a short run
  reaches it sooner. It waits ten seconds at most for the queues: an app whose queue is still held is pruned when it is freed, and
  the steps after it go on. A run that ends before an app is reached leaves its files for a later run.

The cookie mirror stays before the window: it decides the cookies of the tunnel profiles for the first page that loads, so it is
installed before the gate opens (`../route/cookie-mirror/`).

**The delay is three seconds, from the end of the start.** The first tab finishes loading 0.2 to 0.5 s after the window shows on the
Windows starts measured, so three seconds is past it with room, and short enough that the jump list and the retention are in place
before a person looks for either. A longer wait would only lengthen the specs that wait for the prune. The tasks run one to a turn
of the event loop, so a key or a message that arrived during one is served before the next. The timer is unreferenced: a process
that ends first never runs them, and the next start does.

A window the plan fills has no tab until the gate opens: a placeholder new-tab page would flash and then be closed, which is a
tab closing and can close the window.

**The first window is on a budget, and a step before it must not grow with the person.** A step that runs before the first
window registers and publishes; it reads no file per installed item and awaits nothing that grows with the profile. What
must do either runs beside the window or after it, and `scripts/qa/start-budget.mjs` fails the build whose window is late.

**The start-up line is shortened by the program, not by the log.** The log keeps 2000 characters of a line, and a line cut
there is no longer JSON, so a person's log would hold no record at all. `startupLine` takes the length it may have and
leaves hooks out, the quickest first, adding up what it left out per phase. The marks are never left out. The record a
problem report carries is an object, not a line, and holds every hook. Printing the hooks on a second line would keep them
all, but a reader would have to join two lines that a full log may have separated.

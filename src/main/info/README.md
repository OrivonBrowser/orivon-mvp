# `src/main/info/`: the About page, What's new and the task manager

**What lives here.** The two diagnostic pages and what they ask of main. `about-info.ts` turns the facts
of this build (versions, system, paths) and the graphics report into the rows the About page shows, and
`about-domain.ts` answers the page's requests (the version table, the graphics report, whether WebGPU works, what this version changed, and to copy
either table); `about-runner.ts` reads the facts from the running process and writes the clipboard.
What's new: `release-notes.ts` reads a version's shipped entries from `CHANGELOG.md` (the build calls it and folds the result in as `__ORIVON_RELEASE_NOTES__`), `running-release.ts` pairs the running version with those notes, `whats-new.ts` decides whether a start opens the page (new profile, same version, newer, older, no notes), and `whats-new-runner.ts` reads the profile's last version, kept in `intro.json` beside the welcome screen's flag, and tells `index.ts` whether to open `orivon://about/whats-new` in the first window; the read is made while the start wires itself, and the version is written only when the window asks.
`tasks-model.ts` joins the process metrics Electron reports with what main knows each process is showing,
names the rows, and decides which may be ended; `tasks-domain.ts` answers the page's three requests (the
list, to end a process, to go to a tab); `tasks-runner.ts` gathers the metrics and the pages of every
window, signals a process, and activates a tab. The memory shown is each process's own
(`../diagnostics/process-memory.ts`), and the total is the sum of the rows; on macOS it is the working set,
which counts shared memory again in every process, since Electron reports nothing better there. An
integration's hidden host is a row named Integrations, with no address.

**Tied to Electron, in the runners.** `about-runner.ts` and `tasks-runner.ts` import `electron`; the
rest is pure and runs under plain vitest.

**What it depends on.** `electron`; [`../pages/`](../pages/) (the domain type and the page ids);
[`../shell/`](../shell/) (the window registry and the app-tab set, read-only; `intro-state.ts` for the profile's last version); [`../self-update/`](../self-update/) (`github-release-version.ts`, the version order); [`../settings/`](../settings/)
(the downloads folder shown in the table); [`../integration-host/`](../integration-host/) (`host-view.ts`'s `isIntegrationHost`, to name a hidden host's row); [`../graphics/`](../graphics/) (`x11-vulkan-runner.ts`'s reading of what the WebGPU-on-X11 setting did in this run and its one answer to which Ozone platform Orivon draws through, which `about-runner.ts` hands to `webgpu-state.ts`); [`../diagnostics/`](../diagnostics/) (`build-commit.ts`, the commit row; `crash-lookup.ts`, to say that a page the task manager ended is not a crash; `process-memory.ts`, each process's own memory; `gpu-reading.ts`, the one parser of the graphics report and the maker names the graphics rows use; `webgpu-state.ts`, whether WebGPU works).

**What it must never import.** [`../../renderer/`](../../renderer/), and anything in `../shell/` that
would let it change a window other than activating a tab.

**Owner stream.** `shell`.

## Design notes

**A process is ended by a number main looks up again.** The task manager page sends a process id, and
`endProcess` rebuilds the list from a fresh `app.getAppMetrics()` and acts only when that id is in it and
its row is endable. Only a row of tabs and apps is endable: the browser, the graphics process, the network
and other utility processes, an extension, and any process that also hosts one of Orivon's own views (the
window, an overlay, an internal page) are never offered, since ending them would take the window or the
browser's network with them.

**The process is ended through a page that main found in it.** `endProcess` calls `forcefullyCrashRenderer()` on
the page the fresh reading matched to that id, and never signals a bare number, so a process id the system has
since given to something else is never touched. The tab gets the same `render-process-gone` report and the
same crashed state as any crash.

**The first processor reading is shown as unknown.** Electron measures CPU since the previous call, so the
first call reads 0 for every process. A reading more than ten seconds after the last counts as a first one.

**Aliases are the address bar's alone.** `../pages/internal-aliases.ts` is called from the one place a person
types an address; a link, a popup or an external open that names `about:` or `chrome://` is refused as
before.

**The Console panel is asked for until it is selected.** `../devtools/open-console.ts` repeats the request
because the frontend ignores a panel named before it has built its own views.

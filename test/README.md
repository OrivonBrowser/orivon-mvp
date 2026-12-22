# `test/` — the end-to-end suites and the harness they share

**What lives here.** The end-to-end specs, one folder per area (the Layout table below), the shared harness
in [`support/`](support/), and [`apps/`](apps/), the apps those specs serve. Unit tests are colocated
(`src/**/*.test.ts`, `scripts/**/*.test.ts`) and do not belong here; the Node shim's own unit tests are in its
repository ([`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim)), and `node-runtime/` proves the pinned version in a tab.

**What it depends on.** `@playwright/test`, `electron`, and `pngjs` and `pixelmatch` for the visual helpers.

**What it must never import.** Nothing is forbidden in the harness or the specs.
[`apps/`](apps/) is the exception and the point: nothing under it may import anything from
`src/` at runtime, because each one is an ordinary URL-delivered app holding only the
capabilities its manifest declares.

## Layout

A spec goes in the folder of the area it proves. A helper used by one area lives in that area; one used by
more goes in `support/`. A new area is a new folder and a new row here; `npm run check:test-paths` fails a
spec left at the top of `test/` and a folder with no row. File names keep their `e2e-` prefix.
A spec and its tests are named after the behaviour they prove; the app that inspired one is named only
in a code comment ([code guidelines](../docs/development/code-guidelines.md) Rule 8). That holds in `ported-apps/` too, where a spec
runs a real upstream app.

| Folder | What it proves |
|---|---|
| [`app-behaviours/`](app-behaviours/README.md) | What a working app relies on: the catalogue, the specs for what no other area proves, and the rule for when a row and a spec are required |
| `app-loading/` | How an app is found, consented to, pinned, served and isolated: the loader, install consent, served policy, session partitions |
| `capabilities/` | `orivon.*` grants enforced from a real page: net, fs, id, request routing, `web.embed`, web contexts, the permission gate |
| `node-runtime/` | The Node shim in an app tab: child processes, native addons, WASI, sqlite, threads, `Buffer` |
| `ported-apps/` | Real upstream apps running unchanged (the ones that need a ports checkout skip without it) |
| `web3/` | `.eth` and `.og` names, IPFS, Website level and Web3 Score |
| `extensions/` | Chrome extensions: loading, permissions, popups, the store, `webRequest`, uninstall |
| `tabs/` | The tab strip, groups, moves and drags, sleeping, crashes, split view, opening links |
| `toolbar/` | The address bar, its dropdown, search engines and toolbar popups |
| `library/` | Bookmarks, history, downloads, import and the side panel |
| `sites/` | Per-site permissions, privacy, sign-in, certificates and passwords |
| `page/` | What a page in a tab gets: find, zoom, dialogs, tools, menus, the link address bubble, load errors, fullscreen, the reader |
| `shell-pages/` | Settings, the internal pages, the intro screen and the UI kit |
| `telemetry/` | What usage statistics send and when: a real send of both reports to a loopback ingest, and nothing sent without consent or after it is withdrawn |
| `window/` | Launch and start-up, profiles, windows, menus, overlays, shortcuts and theme |
| `qa/` | The QA machinery proving itself: the layout audit, visual states, the failure-evidence bundle, journeys |
| [`support/`](support/) | The shared harness: `launch-electron.mjs` (with `profile-seeds.mjs`, what it writes into a fresh profile, and `launch-env.mjs`, what a launch may do to the machine, and `process-table.mjs`, the process list of each system), `smoke-helpers.mjs`, `e2e-helpers.ts`, the `qa-*` files, `question-support.ts`, and the unit tests of the teardown, the process lists and the chrome-ready waits; [`virtual-hid/`](support/virtual-hid/README.md), a virtual USB HID device made through Docker and `/dev/uhid` |
| [`apps/`](apps/), `fixtures/` | The apps and static pages the specs serve |

`impact-map.json` says which of these areas a changed file reaches, and `spec-weights.json` how long each spec
takes; CI uses them to run only the specs a pull request can reach, in parallel shards
([`scripts/ci/README.md`](../scripts/ci/README.md)). A new `src/` directory needs a rule in the map
(`npm run check:impact-map`).

A spec that needs the real network is opt-in by a variable and skips without it, so a pull request never fails on a public
server: `eth-replay.ts` beside the light client's tests answers from a recorded mainnet session (`fixtures/eth-older-head/`), which `ORIVON_ETH_RECORD=1` records again. `web3/e2e-eth-live.test.ts` (`ORIVON_ETH_LIVE=1`) opens real `.eth` sites from a fresh profile with the product's
own defaults, and `eth-canary.yml` runs it every night ([`scripts/ci/README.md`](../scripts/ci/README.md) section The eth
canary).

`vitest.e2e.config.ts` selects every `test/**/*.test.ts` except `apps/`; CI, `npm run test:e2e` and the
scripts cite it by that path.

## Keys a spec presses and reads

The product binds `Mod` to Command on macOS and to Control elsewhere, and some commands have another key there
(`macDefault` in `src/main/shortcuts/commands.ts`). A spec presses `pressCommand(app, urlPart, 'tab.new')` or
`pressBinding(app, urlPart, 'Mod+Shift+O')` from `support/e2e-helpers.ts`, never `pressKey` with a hard-coded
`'control'`; `pressKey` stays for a key with no modifier or a literal `Ctrl` binding such as `Ctrl+Tab`. The text a menu,
tooltip or Settings row shows for a binding is `shownBinding(bindingOf('tab.new'))` or `keyCapsOf(binding)`. In
Playwright, `ControlOrMeta` stands for `Mod` in a click or a key typed into a text field.

## `support/launch-electron.mjs` — the only correct way to start Electron in this repo

**This machine has `ELECTRON_RUN_AS_NODE=1` set in the ambient shell.** It makes the Electron
binary run as plain Node: no windows, no `MessagePortMain`, no renderer. **It does not fail
loudly** — the process starts, prints nothing unusual, and every test hangs or silently passes
against nothing.

`launchElectron()` strips it and verifies the launch is real. **Never launch Electron
directly.** See [`.claude/skills/orivon-electron/SKILL.md`](../.claude/skills/orivon-electron/SKILL.md).

On Linux, `launchElectron()` also refuses to start unless the command runs under
`node scripts/run/run-headless.mjs` (every npm script that launches Electron does), because a launch
outside it opens a real window on the desktop. Set `ORIVON_ALLOW_VISIBLE_WINDOW=1` for a run you
mean to watch.

## Every launch tears itself down, by construction

`launchElectron()` registers its own `--user-data-dir` temp profile and its own root pid the
moment it creates them (`registerLaunchForTeardown`) -- a caller cannot forget this, because it
is not the caller's step to remember. `closeElectron()` is the one teardown path every e2e file
shares: it runs a caller's own graceful steps (e.g. `closeElectronApp` in `support/e2e-helpers.ts`
closing every tab first, working around `_electron`'s own `app.close()` hang), races
`app.close()` against `APP_CLOSE_RACE_MS`, then UNCONDITIONALLY SIGKILLs whatever is left of the
process tree (real Electron forks GPU/zygote/renderer helpers, so "the tree", not just the root
pid) and removes the temp profile -- in a `finally`, so a thrown graceful step or a hung
`app.close()` still leaves nothing on disk or in the process table. `assertNoElectronSurvivors()`
is the suite's own self-check: called once, in a file's top-level `afterAll`, it fails the run if
any pid the file has closed is still a live Electron process (resolved from the binary each process
runs, never a command-line match -- `pgrep -f node_modules/electron/dist/electron` matches its own
argv too). The process list comes from `support/process-table.mjs`: `/proc` on Linux, `ps` on macOS and
PowerShell's `Win32_Process` on Windows, where an orphan keeps its dead parent's pid, so a process that
started before the parent it names is not counted as its child.

`support/launch-electron-teardown.test.ts` unit-tests all of this against plain `node` child processes,
never a real Electron launch -- see its own header for exactly what that approach can and cannot
prove.

## Failure evidence and visual QA

| File | Job |
|---|---|
| `support/qa-evidence.mjs` | Records each launched app and snapshots it at close; writes the bundle of a failed test. Called by `launch-electron.mjs`; it never throws into a launch or a teardown |
| `support/qa-setup.ts`, `support/qa-global-setup.ts` | Vitest setup: decide per test whether to write or drop the held bundles, and clear `qa-artifacts/latest/` once per run |
| `support/qa-layout-audit.mjs` | The in-page layout audit. Plain JavaScript and self-contained: Playwright serialises the function, so it may close over nothing |
| `support/qa-visual.ts` | The audit wrapper, the machine-local pixel baseline, `captureState` and `checkState` |
| `support/qa-helpers.ts` | A port-0 fixture server, a launched shell, and navigation that waits on what it asserts |
| `qa/` | The specs (`e2e-qa-*`, `qa-visual`, `qa-evidence`); `docs/development/testing.md` section Visual QA and failure evidence lists what each proves |

`launchElectron({ reuseProfile })` relaunches on a profile that `closeElectron(app, { keepProfile: true })`
kept, for a test that needs the first run's state on disk; only a temp `orivon-test-*` directory the
launcher made is accepted, so a spec still cannot reach the real profile.

## Known risk

Where Playwright's `_electron` driver misbehaves with this shell; how a spec drives the shell through it is
[`testing.md`](../docs/development/testing.md) section Playwright's `_electron` driver and this shell.

On a macOS runner, Playwright 1.62 sometimes never attaches a page opened in a later tab: Electron has it loaded
and on screen, and `app.windows()` does not list it, with or without window focus (measured in a live session). A
spec that looks such a page up through `findViewShowing` or `app.windows()` can fail there for that reason alone.
Read the failure's `views.json` and window composite before treating it as a product failure. A spec that does not
need the page itself drives it from the main process, through `app.evaluate` (`webContents.executeJavaScript`,
`sendInputEvent`, `debugger`): `visitWithoutPage` and `hoverWithoutPage` in `support/qa-helpers.ts` do that.

In a profile started again after the one that installed an app with a service worker, the first navigation to the app's
address sometimes keeps loading and never commits (about one launch in twelve on Linux, and on the Windows runner too),
and the same address typed again commits in a fraction of a second. The app is not the cause, the test driver is: Playwright
has Chromium hold every service worker it learns of at its first instruction (`Target.setAutoAttach` with
`waitForDebuggerOnStart`) and lets it go with `Runtime.runIfWaitingForDebugger`. When that release does not come, the worker
stays `starting` and the navigation it answers waits for it; a `Runtime.runIfWaitingForDebugger` from any other session let
every one of seven held workers go at once. Why the release is lost is *provisional*: playwright-core 1.62 detaches a worker
target it meets on a page's session with no such call, and a worker whose start loses that race stays held. The same relaunch
started with no DevTools client on any page (a debugger on the main process only) committed in each of a hundred tries, so a
person's Orivon is not exposed to it. A spec that relaunches such a profile and opens the app's address goes through
`visitAfterRelaunch` in `support/qa-helpers.ts`, which lets the held workers go (`resumePausedWorkers`) when the tab has not
reached the address in 1.5 s and says so in the spec's output.

Reading `webContents.mainFrame` from the main process while a main-frame navigation is pending can crash Electron
44 under load (a breakpoint in `electron.exe`, traced on a Windows runner). A spec that polls frames from
`app.evaluate` skips contents that are still loading.

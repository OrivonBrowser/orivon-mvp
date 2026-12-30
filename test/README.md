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

A spec goes in the folder of the area it proves. A spec here proves a promise of the browser to any integration,
with the fixture integrations of `apps/` and never a built-in package by name; what one package does is proven by
the specs in that package's own `src/packages/<package>/e2e/` folder, which import this harness. A helper used by one area lives in that area; one used by
more goes in `support/`. A new area is a new folder and a new row here; `npm run check:test-paths` fails a
spec left at the top of `test/` and a folder with no row. File names keep their `e2e-` prefix.
A spec and its tests are named after the behaviour they prove; the app that inspired one is named only
in a code comment ([code guidelines](../docs/development/code-guidelines.md) Rule 8). That holds in `ported-apps/` too, where a spec
runs a real upstream app.

| Folder | What it proves |
|---|---|
| [`app-behaviours/`](app-behaviours/README.md) | What a working app relies on: the catalogue, the specs for what no other area proves, and the rule for when a row and a spec are required |
| `app-loading/` | How an app is found, consented to, pinned, served and isolated: the loader, install consent, served policy, session partitions; and, opt-in, a site folder `orivon-sdk build` wrote (`e2e-built-site-folder.test.ts`: the folder opened from a loopback server the way a developer does, the real question answered, every page's title and marker read against what the build's scripts of each kind leave, the same pages as the framework wrote them going dead after the answer, the folder installed with the bundle hash the build printed recorded by the profile, and the visitor page of a built site keeping out of the way; it runs only with `ORIVON_BUILT_SITE` (the site folder), `ORIVON_BUILT_SITE_RAW` (the framework's own output) and `ORIVON_BUILT_SITE_EXPECT` (a JSON file `{ bundleHash, pages: [{ path, title, marker }], control? }`, where `control` is `alive` for an output that carries no script written into its pages) set, and is reported as skipped with the reason in its name otherwise; `ORIVON_BUILT_SITE_URL`, an address on this computer that already serves the folder, makes the first phase open that address instead of a server of its own; the archive `orivon-sdk pack` wrote for such a site is opened as `ipfs://` by the IPFS package's own spec, `src/packages/ipfs/e2e/e2e-built-site-car.test.ts`, which names its inputs in its header; `e2e-dev-site.test.ts` opens, the same way, an address where a site under development answers: the real question answered, each page's marker read again under the policy of a registered site, no policy refusal in the console, one granted call, and the change a shell command makes to the project's source reaching the open page without a new address; it runs only with `ORIVON_DEV_SITE_URL` (the address) and `ORIVON_DEV_SITE_EXPECT` (a JSON file `{ pages: [{ path, title, marker }], hot?: { before, after, document? } }`) set, and the change needs `ORIVON_DEV_SITE_EDIT` (the command) with `hot`, and `ORIVON_DEV_SITE_UNDO` to put the source back; both read a page as the one whose document was loaded from the address they opened, wherever the page's own script moved its address since, and `e2e-page-read-moved-address.test.ts` proves that read against the pages of `app-loading/moved-address/`: a page that replaces its address is read at the address it was loaded from, and an address a new document replaced reads no page) |
| `capabilities/` | `orivon.*` grants enforced from a real page: net, fs, id, request routing, `web.embed`, web contexts, the permission gate |
| `node-runtime/` | The Node shim in an app tab: child processes, native addons, WASI, sqlite, threads, `Buffer` |
| `ported-apps/` | Real upstream apps running unchanged (the ones that need a ports checkout skip without it) |
| `web3/` | `.eth` and `.og` names, IPFS, Website level and Web3 Score |
| `extensions/` | Chrome extensions: loading, permissions, popups, the store, `webRequest`, uninstall |
| `integrations/` | `orivon.use` from a real page and from its Workers: the question a site's first ask draws, what each answer records, the sheet that offers an Explore search for a code nothing provides, what a site holding only a code grant is served, where the question of an app's forked child is drawn (the app's own tab, never the site in front), what a Worker an extension starts there is handed, what Clear browsing data takes from a site that was let use a standard, what the handles of the official codes (IPFS, Swarm, Ethereum, Web3 Score) answer a page, with the shape check every call passes first, the seal of an integration's host (every way a page can try to leave, measured against a loopback probe), a site's Delete and Export while an integration of it runs in the background, and a logic component installed from a site and run in its host's Worker (one call at a time, a call that will not yield stopped, a glue that names a socket refused), and a website that picked an installed tunnel integration (it and a `.eth` name arrive through the tunnel's own sockets and nowhere else, and go through the built-in tunnel when the integration is removed), the daily budget of a metered group, counted and refused by the browser and seen and set by the person in the question and in Settings, and `orivon.pay` from a real page (the click it needs, the one question for the site's right to ask, how a payment the person did not confirm ends), and the name front and a tunnel profile's front each asking the verifier host for a name's outcome on their own route (a `CONNECT` sent to each, the route the host walked, a resolver a tunnel cannot carry ending in a stop there), and the verifier host's own reads of a gateway and a DNS-over-HTTPS server that are named by a host a name resolver answers (from below Chromium by the computer's proxy, from above it by the name front, the computer's proxy hearing nothing of the name); and an integration loaded from a folder (`e2e-unpacked-integration.test.ts`: the Developer switch, the picker, the real question, the card of each folder, Reload on the update path with and without a wider request, Copy log, Remove, a folder with no manifest refused, the switch off), and, opt-in, a folder the SDK wrote (`e2e-unpacked-sdk-folder.test.ts`: a project `orivon-sdk init` made from its name-resolution template is loaded through the Developer switch and the Unpacked view; the question's `Checked` count, the card's `Bundle` line and the resolver's answer to a NAMES_0_3 lookup are read against what the SDK's `test` and `hash` printed, a code-only edit reloads with no question and a wider `uses` asks the update question after the SDK hashes each; it runs only with `ORIVON_UNPACKED_FOLDER` (the project), `ORIVON_UNPACKED_EXPECT` (a JSON file `{ bundleHash, testsPassed, entryId, declarationId }`) and `ORIVON_SDK_ROOT` (an SDK checkout) set, and is reported as skipped with the reason in its name otherwise); and, opt-in, what each kind of integration host costs in memory (`e2e-host-memory.test.ts`: the proportional set size of every process of the running browser read from /proc on Linux, grouped by Electron process type, for none to a ladder of page-hosted and component network nodes, for background nodes started with the browser, and for the utility processes core runs beside the hosts, the IPFS node started offline among them; a measurement and not a check, written to `qa-artifacts/host-memory.json`; it runs only with `ORIVON_HOST_MEMORY=1` set, and is reported as skipped with the reason in its name otherwise) |
| `tabs/` | The tab strip, groups, moves and drags, sleeping, crashes, split view, opening links |
| `toolbar/` | The address bar, its dropdown, search engines and toolbar popups |
| `library/` | Bookmarks, history, downloads, import and the side panel |
| `sites/` | Per-site permissions, privacy, sign-in, certificates and passwords |
| `page/` | What a page in a tab gets: find, zoom, dialogs, tools, menus, the link address bubble, load errors, fullscreen, the reader, and that it sees what a page in Chromium sees |
| `shell-pages/` | Settings, the internal pages, the intro screen and the UI kit |
| `telemetry/` | What usage statistics send and when: a real send of both reports to a loopback ingest, and nothing sent without consent or after it is withdrawn |
| `window/` | Launch and start-up, profiles, windows, menus, overlays, shortcuts and theme |
| `qa/` | The QA machinery proving itself: the layout audit, visual states, the failure-evidence bundle, journeys |
| [`support/`](support/) | The shared harness: `chromium-parity/` (the page that reads what a browser tells a site, its https server, the reference recorded from Chromium and the differences written down), the bytes a unit test of core is fed (`recorded-coin-bytes.ts` over its `.json`, written by `record-coin-bytes.mjs`; `recorded-coin-pins.ts`; `bitcoin-test-wallet.ts`, `eth-account-answers.ts` and `signed-transactions.ts`, which derive, sign and read with the chain libraries themselves), `launch-electron.mjs` (with `profile-seeds.mjs`, what it writes into a fresh profile, and `launch-env.mjs`, what a launch may do to the machine, and `process-table.mjs`, the process list of each system), `smoke-helpers.mjs`, `e2e-helpers.ts`, the `qa-*` files, `question-support.ts`, `web3sites-support.ts` (open a site's row in Settings, Web3sites), `unpacked-support.ts` (a site folder made on disk, the hash and ids the developer kit prints for it, the Unpacked view opened and a card read, the Developer switch turned on), `resume-workers.mjs` (the watcher a spec asks for with `resumeWorkers`, which sets a driven browser's service workers running) and `undriven-shell.ts` (a shell started with no driver), `pickable-dir.ts` (the scratch folder for a file a spec picks or drops, never `os.tmpdir()`, which a run may place under a system folder the picker refuses), `fixture-nodes-env.mjs` (the module code each network of a suite's `ORIVON_TEST_ETH_RPC` answers, as `launch-electron.mjs` hands it to the build's `ORIVON_TEST_NODE_RPC`), `series-chain-fixture.ts` (a small Ethereum chain on loopback whose state a spec scripts: nonces per sender, a transaction held out of every block until `release()`, a foreign one that takes a nonce, receipts with status 0 for data marked as reverting, and calls whose answer changes when a step is mined; its tests are in `tests/`), and the unit tests of the teardown, the process lists, the chrome-ready waits, `evaluateInShowing` and the backing-colour read of `qa-visual.ts`; [`virtual-hid/`](support/virtual-hid/README.md), a virtual USB HID device made through Docker and `/dev/uhid`; [`speculos/`](support/speculos/README.md), a Ledger Nano X in software (Speculos behind a virtual device with Ledger's ids); [`devnets/`](support/devnets/README.md), a local Ethereum node (anvil) made through Docker |
| [`apps/`](apps/), `fixtures/` | The apps and static pages the specs serve |

`impact-map.json` says which of these areas a changed file reaches, and `spec-weights.json` how long each spec
takes; CI uses them to run only the specs a pull request can reach, in parallel shards
([`scripts/ci/README.md`](../scripts/ci/README.md)). A new `src/` directory needs a rule in the map
(`npm run check:impact-map`).

A spec that needs the real network is opt-in by a variable and skips without it, so a pull request never fails on a public
server: `eth-replay.ts` beside the light client's tests answers from a recorded mainnet session (`fixtures/eth-older-head/`), which `ORIVON_ETH_RECORD=1` records again. `src/packages/helios/e2e/e2e-eth-live.test.ts` (`ORIVON_ETH_LIVE=1`) opens real `.eth` sites from a fresh profile with the product's
own defaults, and `eth-canary.yml` runs it every night ([`scripts/ci/README.md`](../scripts/ci/README.md) section The eth
canary).

`vitest.e2e.config.ts` selects every `test/**/*.test.ts` except `apps/`, and every `src/packages/*/e2e/**/*.test.ts`; CI, `npm run test:e2e` and the
scripts cite it by that path.

## Keys a spec presses and reads

The product binds `Mod` to Command on macOS and to Control elsewhere, and some commands have another key there
(`macDefault` in `src/main/shortcuts/commands.ts`). A spec presses `pressCommand(app, urlPart, 'tab.new')` or
`pressBinding(app, urlPart, 'Mod+Shift+O')` from `support/e2e-helpers.ts`, never `pressKey` with a hard-coded
`'control'`; `pressKey` stays for a key with no modifier or a literal `Ctrl` binding such as `Ctrl+Tab`. The text a menu,
tooltip or Settings row shows for a binding is `shownBinding(bindingOf('tab.new'))` or `keyCapsOf(binding)`. In
Playwright, `ControlOrMeta` stands for `Mod` in a click or a key typed into a text field.

macOS differs from Linux and Windows in two places a spec can trip on. ArrowDown or ArrowUp on a closed `<select>` opens its popup there and changes nothing, so a
spec steps a closed select with `selectOption`, or with a letter typed on it (type-ahead, which changes the option on every system). And macOS holds only 127.0.0.1
and `::1` on its loopback: a request to 127.0.0.2 or another 127.x address is not refused but waits out the connect, so a spec that asks such an address from a
page bounds the request (an `AbortController`) and asks it only where the system delivers.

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

`test/vitest.e2e.config.ts` gives every hook 60 s (`hookTimeout`), because a teardown that falls back to the kill can take two of those races and the wait
after them, which is longer than vitest's 10 s default; a hook that needs more passes its own limit.

`support/launch-electron-teardown.test.ts` unit-tests all of this against plain `node` child processes,
never a real Electron launch -- see its own header for exactly what that approach can and cannot
prove.

## A driven launch holds service workers, and a watcher lets them go

Playwright's Electron driver asks the browser to hold every new worker until it has looked at it, and then tells the worker to run. A
service worker it does not set running stays parked before it loads its script, and a tab whose navigation that worker answers (the
worker of a precaching site, installed at a `.eth` name) waits for it as long as the browser runs: the loading screen reads "Page in
progress", the tab has no address, and nothing in the product is stuck. A browser that nothing drives never holds a worker.
A spec whose site has a service worker that answers its pages therefore asks for a second client of the same browser, with
`resumeWorkers: true` on `launchElectron()` (`launchPhase()` of the app-update specs passes it through); a launch that does not ask
has none. The client is `support/resume-workers.mjs`: it reads the debugging port from the profile, attaches to each service worker
a site registered, tells it to run until it has parsed its script, and lets go. `closeElectron()` stops it, and
`workerWatchNotes(app)` says what it did, for a spec that prints what a start did. `web3/e2e-eth-installed-worker-start.test.ts` and
`web3/e2e-eth-app-update-worker.test.ts` ask on every driven launch they make. `support/undriven-shell.ts` starts the shell with no
driver at all (the address on the command line, the main process's own inspector for reads), for a spec that must know what the
browser does by itself; like a driven launch it is refused on a Linux desktop outside `scripts/run/run-headless.mjs`.
`web3/e2e-eth-installed-worker-start.test.ts` starts an installed site both ways and counts the starts that show it.

## Failure evidence and visual QA

| File | Job |
|---|---|
| `support/pay-route-support.ts`, `support/pay-channel-support.ts`, `support/pay-route-bitcoin-support.ts` | A payment carried through the planner and the runner over the devnets: a package's swap hosted as the browser hosts it, the person's Ethereum and Bitcoin keys, and the kept payments. The specs that use them are in each payment package's `e2e/` |
| `support/qa-evidence.mjs` | Records each launched app and snapshots it at close; writes the bundle of a failed test. Called by `launch-electron.mjs`; it never throws into a launch or a teardown |
| `support/qa-setup.ts`, `support/qa-global-setup.ts` | Vitest setup: decide per test whether to write or drop the held bundles, and clear `qa-artifacts/latest/` once per run |
| `support/qa-layout-audit.mjs` | The in-page layout audit. Plain JavaScript and self-contained: Playwright serialises the function, so it may close over nothing |
| `support/qa-visual.ts` | The audit wrapper, the machine-local pixel baseline, `captureState` and `checkState` |
| `support/qa-helpers.ts` | A port-0 fixture server, a launched shell, navigation that waits on what it asserts, and a temp folder whose path does not depend on `TMPDIR` |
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

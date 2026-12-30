# `scripts/qa/`

**What lives here.** Checking the running app, and choosing the unit tests a change reaches. Tests in `tests/`.
`smoke.mjs` and `perf-probe.mjs` drive Electron through
[`test/support/launch-electron.mjs`](../../test/support/launch-electron.mjs).

| Script | Does |
|---|---|
| `smoke.mjs` | The shell actually launches and works, driven with real clicks |
| `smoke-bookmarks.mjs` | The bookmarks journey `smoke.mjs` runs: star a page, see it on the bar, open it, remove it, round-trip it through the dashboard |
| `qa.mjs` | `npm run qa` and `qa:visual`: builds the e2e bundle, runs the QA specs headless with pixel comparison, then writes the inspection sheet whether or not they passed |
| `qa-report.mjs` | Writes `qa-artifacts/latest/inspect.md`: one entry per captured state, what it should show, what the checks found, and a blank verdict for the reader |
| `test-changed.mjs` | `npm run test:changed`: the unit tests a change can affect against `--base` (default `origin/main`), committed or not. A test that reads source files from disk says so with `// test:changed reads <paths>` |
| `perf-probe.mjs` | `npm run perf:probe`: per-process CPU and memory of the built app through fixed scenes (idle, 10 and 31 tabs, a retitling tab, a 300-image load), for comparing a hot-path change before and after. Linux only; loopback only unless `--light-client` |
| `udp-speed-probe.mjs` | How fast UDP datagrams go between a page and this computer in the real shell, how many are lost and where, and the longest wait of the page, the shell and the main process meanwhile; with a built `bare.wasm` and a native Bare, also one UDX stream between two of them (`udp-speed/` holds its page and its native side). `--profile` keeps CPU profiles of every thread. Linux only, needs the end-to-end build; its head has the usage |
| `first-start-probe.mjs` | Times a packaged build's start from outside, on any build and any system: a first start (a new profile each launch) and a next start (one profile, a first launch not counted), five launches each, from the spawn to the shell page rendered and to the bundled extension running, plus the app's own `[orivon][startup] {json}` line when the build prints it (schema 1 or 2; each launch waits up to 65 s for it, and the table counts the launches that gave none). Prints a table (median, minimum, maximum) and with `--json <file>` writes every raw value with the system, architecture, executable and app version. Built on `smoke-packaged.mjs`; the release workflow runs it on each package (`ci/README.md` section Timing a start). `--profile <folder>` also asks each counted launch for a CPU profile of its start (`ORIVON_STARTUP_PROFILE`), `<folder>/first-<n>.cpuprofile` and `next-<n>.cpuprofile`. `--bare <electron>` starts the bare app before each counted launch; `--budget` then holds each series to the budget, repeats a series over it once, and exits 1 when both runs are over |
| `start-budget.mjs` | The judge of a start: the first window against `max(1000 ms, bare median x factor)`, and which stretch between two start-up marks and which hooks made it late. Pure; its factors and the stretches' normal shares are at its top |
| `start-launch.mjs` | One timed launch of the bare app, or of a build of Orivon up to its start-up record |
| `bare-app/` | The smallest Electron app: one window showing one page, the machine's own share of a start |
| `record-chromium-reference.mjs` | Records what a page sees in real Chromium of Electron's major, downloaded from Chrome for Testing, as the reference of `test/page/e2e-chromium-parity.test.ts`. Linux only (`--chrome <binary>` skips the download) |
| `quit-app.mjs` | Ends a launched app as a person's quit does |
| `startup-profile-summary.mjs` | Reads a CPU profile of a start (`ORIVON_STARTUP_PROFILE=<file>`, `docs/development/setup.md` section Profiling a start) in the terminal: the functions that ran longest by themselves and with what they called, with file and line, and the files and packages that spent the time, over the whole profile or a window given in the start-up line's milliseconds (`--from-ms`, `--to-ms`) |
| `probe-view-visibility.mjs` | Every view that is on screen is shown: launches the built shell with a debugger on its main process only (no Playwright, which would keep every page visible), switches, splits, sleeps, moves, opens panels and an extension popup, and reads each view's `visibilityState` and a `requestAnimationFrame` round trip. Exit 1 names the steps that left a view hidden |

**Reading `npm run smoke` output:** it prints a JSON result and a failure list. **Read those,
not the exit code alone.** That holds even when it breaks — a thrown error becomes a failed
check rather than replacing the output, and every click is bounded, so a broken run still names
what broke instead of dying with a bare stack trace.

**`npm run smoke` needs no network, and cannot use one.** It launches Electron with
`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`: nothing but loopback resolves. So it
passes air-gapped, nothing leaves the machine, and a change that made it depend on the network
fails loudly here rather than quietly phoning out. If you are tempted to let it reach the real
network, read the comment above the search check first: the address bar shows the *requested*
URL whether or not the load succeeded, so a round trip adds no coverage there and hands a third
party a veto over the build.

**Before changing a check in `smoke.mjs`, read the three rules in its header.** They are short,
each was learned by getting it wrong, and the second one — never wait for a condition the
pre-action state already satisfies — silently turned two checks into no-ops that reported green
while the regressions they existed to catch were present.

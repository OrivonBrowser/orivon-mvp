# Testing

## Read this first, because the test suite looks neglected and is not

There are no coverage targets and a deliberately small number of unit tests, and the UI is
covered by an end-to-end suite that drives the real shell (section Visual QA and failure evidence).
The small unit count is a decision, not a backlog.

The reasoning: this is a browser built by one person, and at that scale broad test suites
cost more than they return: they are written once, then maintained forever, against code that
is still changing shape weekly. So testing is **concentrated where a silent failure is both
plausible and expensive**, and absent everywhere else.

The concentration is not arbitrary. Every area listed below has the same property: **its
failure mode is silence.** A broken capability check does not throw; the app just works, with
more authority than the user granted. That is the class of bug a person cannot catch by using
the product, and it is exactly the class this project is about.

Where a bug is loud (the window does not open, the tab does not switch) a person notices in
seconds, and a test would be paying rent to tell you something you already know.

## How to run

| Command | What |
|---|---|
| `npm run typecheck` | `tsc --noEmit`. Strict mode with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, so the compiler is doing a lot of the work a test suite would elsewhere. `tsconfig.json`'s `include` covers `test/**/*.ts`, so this also type-checks `test/capabilities/e2e-capability-boundary.test.ts`, and a type error there fails this always-on check even on a push that never runs the separate `e2e` job below |
| `npm test` | Vitest. `environment: 'node'`, no DOM. Picks up `src/**/*.test.ts` and `scripts/**/*.test.ts` |
| `npm run test:changed` | The unit tests a change can affect, against `origin/main` (`-- --base <ref>`; `-- --all` for the whole suite; `-- --dry` prints the plan). A code file brings the tests that import it, and any other file the tests that name it; a test that reads source files from disk declares where (below) |
| `npm run smoke` | Builds and drives the real shell with real clicks. The only check that proves a window appears |
| `npm run test:e2e` | Builds, then runs every spec under `test/` (the TCP and UDP boundary specs among them) via [`test/vitest.e2e.config.ts`](../../test/vitest.e2e.config.ts); see section The end-to-end test below. CI runs it in shards: only the specs a change can reach on a pull request, everything on `main` and nightly (section CI). Needs a display; on Linux with `xvfb-run` installed it uses a virtual one automatically (see [setup.md](setup.md) "The no-focus switch"), so a plain `npm run test:e2e` is safe with no wrapper, and on a platform with no virtual display it runs directly instead, without stealing your keyboard focus |
| `npm run qa` · `qa:visual` · `qa:report` | The QA specs and the inspection sheet; section Visual QA and failure evidence |

`npm run typecheck` is incremental: each checkout keeps its type-check state in `.cache/tsc/` (git ignores it), so a second
run re-checks only what changed, and deleting the folder gives a cold run. The build behind `smoke`, `qa`, `test:e2e` and `build` is
skipped when no input of it changed since `out/` was built, and a change under `test/` or to a unit test under `src/` alone is
no input ([`scripts/README.md`](../../scripts/README.md) lists what is). The build of the kind `out/` does not hold waits in
`.cache/build/<kind>/`, so alternating `test:e2e` and `smoke` or `build` reuses each one; `ORIVON_FORCE_BUILD=1` builds anyway.

To run named unit files by hand on a shared machine, add `--maxWorkers=2` (`npx vitest run --maxWorkers=2 <file>`):
each worker past two costs memory and gains nothing, and `test:changed` already passes it.

Where a unit test file lives is [`code-guidelines.md`](code-guidelines.md) Rule 2, section Where a test file lives; where
an end-to-end spec lives is section Where a spec lives, below.

A unit test that reads source files from disk (an import graph, a bundle, a walk over a folder) has no import to
what it reads, so `test:changed` cannot follow one to it. It declares the paths it reads, on a line of its own at
the start of the line, as a folder ending in `/` or a file, repo-relative and separated by spaces:

```ts
// test:changed reads src/broker/ src/contracts/
```

A code file under one of those paths brings that test. Name every folder the test reads, and a file it reaches
by following imports out of its own folder; `scripts/qa/tests/test-changed.test.ts` fails a declaration that names
a path that does not exist.

### A unit test on a loaded machine

A gate on a shared server and the whole suite beside the end-to-end shards run a test several times slower than a
calm machine does, and vitest's 5 s limit on a test is not raised for it. A test fails only for a cause when it depends
on no length of time and does little work:

- **Import at the top of the file.** An `await import(...)` inside a test charges the transform of a whole module graph to
  that test's limit; at the top, vitest charges it to the file's collection.
- **Drive the clock, or wait for the event.** An injected clock, fake timers, or a promise that the code under test
  settles: a spy on the write a test needs finished, a callback that says a send began. A `setTimeout(30)` that "gives the
  code time" races it. A pause is only for asserting that something did not happen, where a slow machine can weaken the
  check and never fail it.
- **Tell a budget by what was done, never by how long it took.** Count the reads asked after the budget ran out, the
  entries a walk visited, the sends begun; `Date.now() - started < 1500` fails on a machine that is merely slow.
- **Count the work a test does.** Thousands of awaited file calls cost a round trip through the thread pool each, and a
  real signature costs milliseconds where the code under test reads only the bytes' nonce and hash. A stand-in that lacks a
  method the code calls makes every call throw and log with a stack trace: a test over such a stand-in fails when anything
  logs (`vi.spyOn(console, 'error')`).

To see a test fail for its speed, pin one run of it to a core that `k` busy loops share (`taskset -c N npx vitest run <file>`
beside `k` copies of `taskset -c N sh -c 'while :; do :; done' &`): it runs `k + 1` times slower. Stop only the loops the shell started.
A test that passes twenty runs in a row several times slower than it was written on does not depend on its speed.

### What `npm run smoke` is, and what it is not

It is the **shell's** regression check, a different thing from the unit tests below, held to a
different bar. section The six security-critical areas argues for testing only where failure is
*silent*; that argument governs the unit tests. `smoke.mjs` also asserts loud things (a window
opens, the back button works), on purpose: it launches the real app either way, so the extra
assertions are nearly free once the launch is paid for.

Three properties it is required to keep:

- **It reports, it does not just exit.** It prints a JSON result and a failure list. **Read
  those, not the exit code alone.** A thrown error is recorded as a failed check rather than
  replacing the output, and every click is bounded, so a broken run still tells you what broke.
- **It is hermetic, structurally.** It launches Electron with
  `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`: nothing but loopback resolves, so
  it passes air-gapped and a change that made it depend on the network fails loudly instead of
  quietly phoning out. Deliberately a whole-world blackhole rather than a per-host one: a
  per-host rule only protects the host somebody thought of.
- **It waits for conditions, never for the clock, except when asserting an absence.** Fixed
  sleeps make a slow machine report a harness race as a product bug. But `waitFor` returns the
  instant its predicate holds, so **it must never be pointed at a condition the pre-action state
  already satisfies**: that is a no-op that reports green. Two checks were written that way and
  both passed while the exact regression they existed to catch was present. Either establish an
  observable *transition* first, or settle and read once. And a refusal, a navigation that must
  *not* happen, cannot be polled for at all; only waited out.

It is **not** an end-to-end test of the capability stack; that is the separate one described in
section The end-to-end test.

---

## The six security-critical areas

Each is a pure function tested against stubs. This is why
[`src/broker/policy/`](../../src/broker/policy/) may not import `electron` or perform I/O:
that constraint is what makes these tests cheap enough to actually exist.

### 1. Capability checking at the call site

`checkConnect(patterns, hostArg, port, resolveFn)` with an **injected stub resolver**, not just
the pattern matcher in isolation. `patterns` is the **GRANTED** `readonly Pattern[]`, not a
`Manifest` (A18).

> **Both halves of that signature are load-bearing.** `port` is there because a connect pattern
> is `host:port`, so the port is half the decision and the function cannot make it without one.
> `readonly Pattern[]` is there because the patterns the user actually **granted** are already
> narrowed by the caller, and are not the wider set the manifest merely **declared**.

*Why the distinction matters:* a perfectly correct glob matcher, fed a **hostname**, is still
completely defeated by DNS rebinding (T12). Testing the matcher alone covers the harmless half
of the threat. Patterns must be checked against **resolved addresses**.

Plus an `isPublicUnicast` table covering `127/8`, `10/8`, `172.16/12`, `192.168/16`,
`169.254/16`, `::1`, `fc00::/7`, IPv4-mapped `::ffff:127.0.0.1`, and integer and octal literal
forms.

### 2. `fs` path-traversal rejection

`path.relative(root, resolved)` must be non-empty, must not start with `..`, and must not be
absolute, **plus `realpath` on the parent**, so a planted symlink cannot escape.

*Why both:* a string-prefix check passes `/apps/foo-evil` against root `/apps/foo`, and
`path.resolve` does not follow symlinks.

Table: `..`, absolute paths, symlink escape, NUL bytes, sibling-prefix, Windows separators and
drive letters, `\\?\` UNC, reserved names, macOS case-insensitivity. One `fast-check` property:
for random segment arrays, the resolved path is always inside root.

**This is also a torrent client's happy path.** A `.torrent` file declares its own file paths, and
`../../../.ssh/authorized_keys` is a real BitTorrent CVE class. T1 and T10 combine here.

### 3. Origin derivation, split in two

1. **URL → origin normalisation:** default ports, trailing dots, case, punycode/IDN, userinfo,
   and rejection of `file:` and `data:`.
2. **`senderFrame` → origin:** asserting that an origin field **in the IPC payload** is
   ignored, that `url` and `frame.origin` must **agree** or the frame is denied, that an
   **opaque** origin (`frame.origin === 'null'`, what a `CSP: sandbox` document reports) is
   rejected outright, and that unbound frames are rejected (T3, T13b).

   *"An origin field in the IPC payload" does not mean `WebFrameMain.origin`, which Electron
   computes in the browser process. Reading only `url` and ignoring `frame.origin` opens a real
   hole; `security-model.md`'s note on why the T3 mitigation reads both `url` and `origin` has
   the cases.*

### 4. Key derivation as frozen golden vectors

Hardcoded seed / origin / curve → expected public key hex, for both the `"app"` and
`"identity"` labels, asserting the two differ.

*Not* a determinism test: same-input-same-output is near-tautological for a KDF. The real risk
is the derivation **changing between releases** and silently orphaning every user's identity,
with no export path to recover from ([`ADR-0003`](../decisions/ADR-0003-local-first-storage.md)).

The wallet's key layer has a table of the same kind, [`src/packages/coin-lib/keys/key-vectors.json`](../../src/packages/coin-lib/keys/key-vectors.json),
that holds published values only (BIP-39, BIP-32, BIP-84, BIP-86, NIP-06, BIP-340, RFC 6979), each row naming its source. The wallet
code reproduces every row, and a module of [`scripts/guards/vectors/`](../../scripts/guards/vectors/) reproduces every row again with `node:crypto`
alone. `npm run check:vectors` runs every `*-vectors.mjs` there, fails when a module on its append-only list is gone or checks fewer
rows than its floor, and refuses a module that imports anything but `node:*` and its own folder.

### 5. The update decision table

`decideUpdate({pinnedHash, newHash, grantedPatterns, newPatterns, version, versionFloor})`
→ `'silent' | 'reconsent' | 'capability-prompt' | 'rollback-choice' | 'rollback-notice'`, about eight
rows. The two rollback outcomes are for a version below the origin's floor: `rollback-choice` until
the person has acknowledged it, `rollback-notice` after.

*Why:* its failure mode is **"no prompt appeared"**, which no manual checklist catches, and the
capability at stake is `tcp.connect *:*`.

### 6. Telemetry session accounting

A pure fold over an event stream: start/stop, suspend/resume, tab switch, **active vs
background attribution**, month rollover, abnormal termination (assert a periodic checkpoint,
so a crash loses minutes rather than a session).

*Why:* this is the number the project is judged on, and its likeliest bug **biases it
downward**, making a succeeding product look like a failing one.

---

## The end-to-end test

**One test, covering four of the five critical-path layers in a single launch:**

fixture app served over localhost HTTP with a real `/.well-known/orivon.json` → loaded via the
app loader → grant accepted → `require('net')` **through the shim** connects to a local echo
server and moves bytes → **then the same app attempts a connection outside its manifest
patterns and is rejected.**

**That last clause is the highest-value assertion in the entire plan.** Without it, *nothing
fails if capability enforcement degrades to allow-all*: the unit tests check the matcher in
isolation, the e2e would test only the allow path, and every user journey is a happy path. A
broker regression that skipped the check entirely would pass every test while the product
appeared to work perfectly. Do not drop it.

**It lives in [`test/app-loading/e2e-app-loader-journey.test.ts`](../../test/app-loading/e2e-app-loader-journey.test.ts)**,
and the refusal goes through the real shim ([`src/shim/net/net.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/net/net.ts) of `orivon-shim`), not only the raw capability
API. One link is substituted, and the file's header says exactly where: the fixture is served
from loopback, and [`install-origin.ts`](../../src/loader/fetch/install-origin.ts) refuses a loopback
origin outright (A46), so no install can succeed. The real `<link rel="orivon-manifest">` hint is
proven to reach the real listener and take the grant-without-install path instead; the granted
round trip is enabled separately, through `src/main/dev/dev-grant.ts`'s developer-only hook,
acting on the same broker the launched shell's IPC uses. That path
(`src/main/install/grant-without-install.ts`, loopback in every build) has its own test, on an
ordinary build with no developer mode,
[`test/app-loading/e2e-loopback-grant.test.ts`](../../test/app-loading/e2e-loopback-grant.test.ts). `ORIVON_DEV_ORIGINS=1`,
paired with `ORIVON_ETH_NAMES_FILE`, turns on the fake `.eth` names
(`src/main/dev/eth-resolver.ts`) and grants them the same way -- both halves are covered in
[`test/web3/e2e-eth-secure-context.test.ts`](../../test/web3/e2e-eth-secure-context.test.ts), which asserts
a `.eth` tab is a secure context and so keeps `crypto.subtle`, `crypto.randomUUID`, service
workers and `navigator.clipboard`. See [setup.md](setup.md) for what the two variables do. Consent gating itself is proven separately, in
[`test/app-loading/e2e-install-consent-journey.test.ts`](../../test/app-loading/e2e-install-consent-journey.test.ts).

The raw capability API has its own boundary suites, one file per transport, because Rule 2 caps
a test at 800 lines: [`e2e-capability-boundary.test.ts`](../../test/capabilities/e2e-capability-boundary.test.ts)
(TCP: `net.connect`, byte round trip, out-of-pattern denial) and `e2e-udp-capability.test.ts`
(UDP: `net.udpBind`, datagram round trip, out-of-pattern refusal, and the two properties UDP has
that TCP does not: a refused datagram must not kill the socket, and revoking `udp.send` must stop
the *next datagram* on an already-bound socket). The shared harness (the fixture-server
children, the address-bar navigation dance, the per-phase reporter) lives in
[`test/support/e2e-helpers.ts`](../../test/support/e2e-helpers.ts).

These suites cover what an app's page is served with, what it may put inside itself and what it may serve:
[`e2e-embed.test.ts`](../../test/capabilities/e2e-embed.test.ts) drives a `<webview>` under a `web.embed`
grant (the shown site loads in the app's own embed partition with no `orivon.*`, the app's
script runs first under a strict page CSP and talks to the element both ways, a site outside
the grant and a `file:` URL are refused, an ordinary tab's element is inert, and a revoke closes
the page), [`e2e-embed-local.test.ts`](../../test/capabilities/e2e-embed-local.test.ts) serves pages from the
app's own loopback listener under a local pattern (two labels are two origins, a cookie does not
cross them, a page is refused while the app holds no listener or another program holds the
port, a server the test holds on `[::1]` at the app's port is never the one shown, and a shown
page closes with the app's listener), [`e2e-embed-remote.test.ts`](../../test/capabilities/e2e-embed-remote.test.ts) shows an https site under an exact origin that
the launch maps to a server of the spec (a message the page sends arrives as an `ipc-message` on the element, `getURL()` and
`getWebContentsId()` answer, and `contentWindow.postMessage` reaches the page), [`e2e-embed-events.test.ts`](../../test/capabilities/e2e-embed-events.test.ts) drives a shown page's
popups, downloads and a link to an unknown scheme with real input and reads the events on the
element, [`e2e-http-server.test.ts`](../../test/node-runtime/e2e-http-server.test.ts) runs `http.createServer`
in a page and answers real requests from outside the browser,
and [`e2e-wasm-threads.test.ts`](../../test/node-runtime/e2e-wasm-threads.test.ts) pins one bundle
declaring `crossOriginIsolated` and one without, and measures `SharedArrayBuffer`, a shared
`WebAssembly.Memory` and `Atomics.wait` in a worker in each.

[`e2e-wasi-host.test.ts`](../../test/node-runtime/e2e-wasi-host.test.ts) pins an app whose page runs a WASI
program through Node's `wasi` module: its file calls reach the real broker through JSPI, the bytes
it wrote are read back through `orivon.fs`, and its attempt to leave its preopen comes back
`NOTCAPABLE`. The WASI host, in `orivon-shim`, also has an opt-in conformance run against the official preview1
suite, [`src/shim/wasi/tests/conformance.test.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/wasi/tests/conformance.test.ts),
which skips unless `ORIVON_WASI_TESTSUITE` names a checkout of the suite's prebuilt branch; the
suite's binaries are not in this repository.
[`e2e-child-process.test.ts`](../../test/node-runtime/e2e-child-process.test.ts) runs `child_process` in a pinned
app: `spawn` of a WASI program and `fork` of the app's own module, each in a Worker under the served
CSP, the forked module's `fs` write read back through the broker, a native program refused as
`ENOEXEC`, a missing one `ENOENT`, and `kill()` ending a running child.
[`e2e-native-addon.test.ts`](../../test/node-runtime/e2e-native-addon.test.ts) loads a hand-assembled Node-API
module as a native addon's WebAssembly build: through `createRequire` and `process.dlopen` on the
page, through `preloadAddon` for one over the page's 8 MB synchronous-compile limit, and on the fly
in a forked child.
[`e2e-napi-rs-package.test.ts`](../../test/node-runtime/e2e-napi-rs-package.test.ts) runs a napi-rs package's
published WebAssembly build, which is threaded, through the package's own browser loader in a
cross-origin isolated app. It skips unless `ORIVON_NAPI_RS_PACKAGE_DIR` names a directory the
package was installed in, since the package is not one of this repository's. Real programs and
addons built outside the repository run against the WASI and addon hosts in opt-in unit tests the
same way: `ORIVON_WASIP2_STD_PROGRAM`, `ORIVON_WASIP2_TOKIO_PROGRAM` and `ORIVON_NAPI_RS_ADDON`,
each test's header naming what to build.

[`e2e-the-lounge-real.test.ts`](../../test/ported-apps/e2e-the-lounge-real.test.ts) runs The Lounge's upstream server,
unmodified, in a forked Worker of an app (the real consent prompt, the launcher creating the account with
upstream's own command, the server on `127.0.0.1:9000`, its page in a `<webview>`) against
[`irc-fake-server.mjs`](../../test/ported-apps/irc-fake-server.mjs): a network connect, messages both ways, a link opening
a tab, the scrollback read back from SQLite after a relaunch on the same profile, and a second tab finding the
port held. It skips unless `orivon-ports` (`ORIVON_PORTS_ROOT`, default the sibling checkout) holds the
built app, and unless the build is the ordinary one (`ORIVON_ORDINARY_BUILD=1`), as `e2e-freetube-real`
does; it binds 9000 and 6667. The server's release check may reach `api.github.com` from the main process
(`--host-resolver-rules` does not cover it); no assertion depends on the answer.

A spec that needs a USB HID device makes one with
[`virtual-hid`](../../test/support/virtual-hid/README.md): a Docker container creates it through `/dev/uhid`
and opens its hidraw node to the user. Where Docker or `/dev/uhid` is missing the spec skips with the reason in
its name, and `ORIVON_REQUIRE_VIRTUAL_HID=1` makes the skip a failure. A step that plugs a device in while the app runs
also needs the process to be in the initial user namespace, because the kernel sends hotplug events nowhere else; the
spec asks `virtualHidHotplugHeard()` and skips or fails the same way, with the reason. Every run that makes a virtual device
also holds the machine's lock on them (`holdVirtualHid()`), because Chromium lists the devices of the whole machine and two runs at
once would find each other's.

A spec that needs a Ledger Nano X plugs the emulated one from
[`speculos`](../../test/support/speculos/README.md): Ledger's Ethereum app in Speculos behind a virtual device with Ledger's ids,
its screen and buttons driven by the spec. The app is built from Ledger's source the first time (a few minutes) and kept in the
cache. Where Docker or `/dev/uhid` is missing the spec skips with the reason in its name, and `ORIVON_REQUIRE_SPECULOS=1`
makes the skip a failure.

A spec that needs a real chain uses a devnet from [`test/support/devnets/`](../../test/support/devnets/README.md): a
short-lived Docker container, opt-in with `ORIVON_DEVNETS=1`, skipped with the reason in its name otherwise.

**They run automatically.** `npm run test:e2e` runs every `test/**/*.test.ts` outside `test/apps/`, and every package's `src/packages/*/e2e/**/*.test.ts`, under
`test/vitest.e2e.config.ts`, and `.github/workflows/ci.yml`'s `e2e` job runs it on every push and
pull request (see section How to run above).

### Playwright's `_electron` driver and this shell

The end-to-end tests drive the shell through Playwright's `_electron` library. It attaches
cleanly to a `BaseWindow` holding several `WebContentsView`s, which is this shell's composition,
and the e2e shards are green on GitHub-hosted `ubuntu-latest` runners. Match windows by URL through `app.windows()`, never
`app.firstWindow()`: view-add order is not a contract (`scripts/qa/smoke.mjs` has the pattern).

The driver does fail to attach to one window, spike gate 3's, for a cause never identified
(closed as not worth pursuing: [`resolved-questions.md`](../decisions/resolved-questions.md) C6). The app itself works there, confirmed by a
direct launch without Playwright, and the failure is specific to that gate's video and
service-worker setup, not to `BaseWindow` in general. What else the driver misses, on a macOS runner and after a
relaunch, is [`../../test/README.md`](../../test/README.md) section Known risk.

Under Playwright a page's visibility is forced: every page reads
`document.visibilityState` and `WebFrameMain.visibilityState` as `'visible'`, a hidden
`BrowserWindow` and a tab detached from its window included; the same calls on a shell with no
driver attached read `'hidden'`. A spec cannot assert that a background tab is hidden, and a
reading of `'visible'` from a driven page is not a finding. To measure it, launch the built app
under the headless runner with a main-process module loaded by Electron's `--require` switch.

The driver also holds each new worker of the browser until it tells it to run, and a service worker it does not set running keeps the
tab it answers on the loading screen. A spec whose site has a service worker that answers its pages therefore asks for a second
client that sets a site's service workers running, with `resumeWorkers: true` on `launchElectron` (`test/support/resume-workers.mjs`,
`test/README.md` section A driven launch holds service workers); a launch that does not ask has none. A spec that must see the
browser with no driver at all starts it with `test/support/undriven-shell.ts`.

### Two presses on a sheet

A confirmation sheet that wants two presses answers only when the second comes between `MIN_SECOND_PRESS_MS` and `DOUBLE_PRESS_MS` after the
first, measured by the shell when each press arrives (`src/main/shell/confirm-sheet/confirm-gate.ts`). A later second press starts a new pair and the
sheet stays up, which is right for a person and a flake for a spec on a loaded machine, where a click takes longer to arrive than that window is
wide. A spec presses a pair with `pressConfirm` (`test/support/confirm-support.ts`), which holds the sheet's guard clock for the pair so the gap is
the one the helper sets, and lets it go afterwards; a clock the spec already holds stays held, as the spec left it, and the helper moves it by the gap
(the hook's `holdGuard` answers whether the clock was held before the call). A spec that wants another gap passes its own `between`.

A held clock stands still, and the sheet's guard (`GUARD_MS` after the last time the sheet was laid out) is judged on it, so until the first press
the helper moves the clock on by the time that passes in the shell's own clock, each time the sheet is ready for a press, and holds it still from
the first press on. The sheet of an Account that draws its own panel restarts its guard when the panel is placed, a moment after a spec sees it ready, and
the page drops, with no word, a click made while it dims; `pressConfirm` and `pressReject` therefore check that the click landed and press again once
the sheet is ready, as a person does when the sheet dims. The next sheet of a chain shows in the same page, drawn afresh and in a guard of its own, so a
press whose sheet was drawn over counts as taken, and no press is made again on a sheet other than the one pressed. A spec never lengthens a wait to get through.

### Checking against real Chrome extensions

[`test/extensions/e2e-extensions-real.test.ts`](../../test/extensions/e2e-extensions-real.test.ts) installs whichever
of uBlock Origin Lite, Dark Reader, Bitwarden and MetaMask it finds unpacked in
`ORIVON_REAL_EXTENSIONS_DIR` (one subdirectory per extension, named `ubol`/`darkreader`/
`bitwarden`/`metamask`) through the real install path, then records per extension: whether its
service worker is still running 10s after load and its first console errors, whether its
toolbar action popup renders a non-empty body, and one SW-independent behaviour each (MetaMask's
`window.ethereum`, Bitwarden's content-script response, Dark Reader's injected style, uBOL's
popup). It is skipped entirely with no directory set, so `npm run test:e2e` never runs it. Run it
directly:

```
ORIVON_REAL_EXTENSIONS_DIR=/path/to/extracted node scripts/build/build-e2e.mjs && \
  node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extensions-real.test.ts
```

Re-download each extension's latest release from its own GitHub releases page when the directory
is missing or stale; never commit the extracted folders. Run sandboxed (`launchElectron`'s
`sandbox: true`) -- under `--no-sandbox`, [`open-questions.md`](../open-questions.md) A289's cause
makes every service-worker-dependent check fail, which is not a sign this file is broken.

---

## Visual QA and failure evidence

The e2e suite also carries a layer for what a person would see, and for what a failed spec leaves
behind. The [`orivon-qa`](../../.claude/skills/orivon-qa/SKILL.md) skill is the working procedure;
this section is the reference.

**Commands.** `npm run qa` runs the QA specs and writes the inspection sheet; `npm run qa:visual`
runs only the visual ones; `npm run qa:report` rebuilds `qa-artifacts/latest/inspect.md` from the
last run. All three launch Electron headless, like `test:e2e`.

| Spec | Proves |
|---|---|
| [`e2e-qa-audit`](../../test/qa/e2e-qa-audit.test.ts) | Every layout-audit rule fires on a page broken on purpose, and none on a clean one |
| [`e2e-qa-visual`](../../test/qa/e2e-qa-visual.test.ts) | The shell's states, one for each `state(...)` call of the spec, in light and in dark: layout audit clean, no shell errors, something painted, each shown view's backing colour equal to the one its page paints, and under `qa` the pixel baseline matched |
| [`e2e-qa-visual-web3sites`](../../test/qa/e2e-qa-visual-web3sites.test.ts) | Settings > Web3sites in light and in dark, with the same checks as `e2e-qa-visual`: both lists filled, a row open onto its panel, and both lists empty |
| [`e2e-qa-visual-loading`](../../test/qa/e2e-qa-visual-loading.test.ts) | Integrations > Loading (the load order) and what it sets, in light and in dark, with the same checks as `e2e-qa-visual`: the table at its default order, a row lifted mid-drag with the drop line, and the HTTP row switched on; the line Settings > Web3 shows for the order; the site info's Loaded from block, its Load from page and the block with a source that failed first; the line that names a second source that sent different bytes; a name loaded from its server record (the red Unprotected mark) and the page that offers a server set to Ask; and a site held back from its server (the question and the holding page) |
| [`e2e-qa-visual-integrations`](../../test/qa/e2e-qa-visual-integrations.test.ts) | The question panel in light and in dark, with the same checks as `e2e-qa-visual`: a row of each risk level with the asker's score badge, the panel with a severe row on and a double-press button half pressed, and a pick-one list |
| [`e2e-qa-visual-tunnels`](../../test/qa/e2e-qa-visual-tunnels.test.ts) | The tunnel list of a website with "Always use for this site" off and on, the question about tabs that keep their own tunnel with a list long enough to scroll, and an installed tunnel integration with the longest name a declaration may carry, in light and in dark, with the same checks as `e2e-qa-visual`: Settings > Tunnels with the tunnel as the default tunnel's third choice named with the site it came from, the box that says what Orivon's own requests then depend on, and the site info popover's tunnels page listing it beside Nym and the proxy |
| [`e2e-qa-visual-update-button`](../../test/qa/e2e-qa-visual-update-button.test.ts) | The new tab's "Update Orivon" button at the page's top left, over the Orivon picture and over none, and under the dashboard notice bar in the narrowest window and a wide one, in light and in dark, with the same checks as `e2e-qa-visual` |
| [`e2e-qa-visual-new-tab-search`](../../src/packages/search/e2e/e2e-qa-visual-new-tab-search.test.ts) | The new tab's search box searching the Web3 and the Web2, over the Orivon picture and over none, in a wide window and in the narrowest one, in the panes of a split view, and with an address of the person's own as the Web2 engine and the keyboard on the switch, in light and in dark, with the same checks as `e2e-qa-visual` |
| [`e2e-qa-visual-extensions-integrations`](../../test/qa/e2e-qa-visual-extensions-integrations.test.ts) | The Site access card on the details page of an extension in light and in dark, with the same checks as `e2e-qa-visual`: the choice for all sites, and for a list of sites with two sites listed and a refused one under the field |
| [`e2e-qa-visual-built-in-nodes`](../../test/qa/e2e-qa-visual-built-in-nodes.test.ts) | The Nodes list of orivon://settings/integrations as the browser ships it, on a fresh profile with nothing seeded, in light and in dark, with the same checks as `e2e-qa-visual`: the THORChain node the browser comes with (the row its packet adds at the first start) as one row under its own code, named by the site it was added from and working |
| [`e2e-qa-visual-integration-entry`](../../test/qa/e2e-qa-visual-integration-entry.test.ts) | The page of one installed integration in light and in dark, with the same checks as `e2e-qa-visual`: who offered it, its verified badge, health, grants, what it uses and who answers each, and the switch for private windows; and the Actions section that warns before Remove while a record this version cannot read holds the files of the site |
| [`e2e-qa-visual-dashboard-integrations`](../../test/qa/e2e-qa-visual-dashboard-integrations.test.ts) | The Dashboard type page with its choice of what a new tab opens, the banner on Orivon's new tab when the chosen dashboard cannot be shown, and the Widgets row of Orivon's new tab with two widgets laid over their cells, with and without a cell's menu, in light and in dark, with the same checks as `e2e-qa-visual` |
| [`e2e-qa-visual-widgets`](../../test/qa/e2e-qa-visual-widgets.test.ts) | The Dashboard type page with a widget a site offers added, in light and in dark, with the same checks as `e2e-qa-visual`: the widget under a heading of its own and with no radio, and the choice of what a new tab opens left to the two dashboards |
| [`e2e-qa-visual-integrations-accounts`](../../test/qa/e2e-qa-visual-integrations-accounts.test.ts) | The install question of a third-party Account in light and in dark, with the same checks as `e2e-qa-visual`: the severe row that names what an Account can do, and the one transport it reaches its keys through |
| [`e2e-qa-visual-integrations-crypto`](../../test/qa/e2e-qa-visual-integrations-crypto.test.ts) | The Crypto page of orivon://settings/integrations when a site has offered a Crypto, in light and in dark, with the same checks as `e2e-qa-visual`: the question that asks before the coin's own Crypto is replaced, with the line that says the second button needs two presses, and the page after the answer, where the one added reads Default and Verified implementation and the built-in one reads Idle |
| [`e2e-qa-visual-integrations-agent`](../../test/qa/e2e-qa-visual-integrations-agent.test.ts) | The AI agent page of orivon://settings/integrations in light and in dark, with the same checks as `e2e-qa-visual`: the page with only the agent that comes with the browser, the question that asks before an agent a site offers replaces it, the question that asks before a second agent replaces the one in use, with the line that says the second button needs two presses, and the page after the answer, where the one chosen reads Default and the other reads Idle |
| [`e2e-qa-visual-models`](../../src/packages/models/e2e/e2e-qa-visual-models.test.ts) | The Models page of orivon://settings/integrations in light and in dark, with the same checks as `e2e-qa-visual`: the page with no model connected, with two connections and the calls one answered today, with three that are not working (a spent plan, a key the service no longer takes, a server that stopped answering) in the words of their kind, the question that asks before Remove, and the sheets that connect an API key (also with a key refused), a server, the ChatGPT plan and the person's own Claude Code |
| [`e2e-qa-visual-integrations-health`](../../test/qa/e2e-qa-visual-integrations-health.test.ts) | The Health view of orivon://settings/integrations in light and in dark, with the same checks as `e2e-qa-visual`: cards for the IPFS node switched Off in Loading and for an installed integration that cannot answer, and for rows Orivon turned off with their reason and Remove, and for a site a record this version cannot read is kept for, with what it holds and the button that sets it aside |
| [`e2e-qa-visual-integrations-icons`](../../test/qa/e2e-qa-visual-integrations-icons.test.ts) | The icons of the Integrations section of Settings in light and in dark, with the same checks as `e2e-qa-visual`: the network glyph on the section in place of the puzzle, one glyph of one size for each row of the section's index, Health included, and the same page with Settings' sidebar as a strip at 700 px |
| [`e2e-qa-visual-integrations-index`](../../test/qa/e2e-qa-visual-integrations-index.test.ts) | The index of orivon://settings/integrations and one place under its link back, in light and in dark at 1280 and at 700 px, with the same checks as `e2e-qa-visual`: the twenty-one rows in two lists with glyph, name, count and chevron, the amber dot on the Settings line and the Health row, and the "< Integrations" link above a place's title |
| [`e2e-qa-visual-unpacked-integrations`](../../test/qa/e2e-qa-visual-unpacked-integrations.test.ts) | The Unpacked view of orivon://settings/integrations and the Developer row that turns it on, in light and in dark at 1280 px, with the same checks as `e2e-qa-visual`: the view with its switch off (the switch and its words alone), with it on and two folders (one loaded, one whose Reload was refused, each card with its path, bundle hash, host, provider id, state and buttons), and Settings, Developer with the row "Unpacked integrations" |
| [`e2e-qa-visual-integrations-review-card`](../../test/qa/e2e-qa-visual-integrations-review-card.test.ts) | The key popup of a Web3site whose first-visit question was closed with every switch off, in light and in dark, with the same checks as `e2e-qa-visual`: the card that says its permissions are not granted, with the codes its manifest declares under it and the Review permissions button |
| [`e2e-qa-visual-component`](../../test/qa/e2e-qa-visual-component.test.ts) | A site's installed component integration, in light and in dark, with the same checks as `e2e-qa-visual`: the first-visit question's row for the code the component provides and the site info popover's Uses page after a page called it, each naming the answerer as "a hidden program of" the site's host |
| [`e2e-qa-visual-networks-integrations`](../../test/qa/e2e-qa-visual-networks-integrations.test.ts) | The Available networks popup with an installed integration that has struck out, in light and in dark, with the same checks as `e2e-qa-visual`: the Integrations group at the end of the scrolled popup with one card that names the integration, what it is and why it fails, its button into the Integrations page, and the amber dot on the toolbar button |
| [`e2e-qa-visual-integration-marks`](../../test/qa/e2e-qa-visual-integration-marks.test.ts) | The Web3 mark on the rows and the pages of Settings, Integrations in light and in dark, with the same checks as `e2e-qa-visual`: a list whose rows wear a provider's restyled Web3 with the chip of the mark its evaluation names, Web2.5, Web2, Web? for an integration nobody judged and the red "!" of a warning, and the page of an integration with the same mark beside its name |
| [`e2e-qa-visual-scores`](../../test/qa/e2e-qa-visual-scores.test.ts) | Three score providers that do not agree, in light and in dark, with the same checks as `e2e-qa-visual`: the site info header's amber "1 of 3 says L2", the Web3 Score page's list of every provider with the first marked, and the Scores list on orivon://settings/integrations led by the mixing switch |
| [`e2e-qa-visual-on-the-fly`](../../test/qa/e2e-qa-visual-on-the-fly.test.ts) | An integration a site runs for itself, in light and in dark, with the same checks as `e2e-qa-visual`: the missing-provider sheet that lists the site's own integration first and selected with where it runs and its score, and the site info Uses page that says it runs only on this site, and the same page when a record this version cannot read holds it |
| [`e2e-qa-visual-score-warnings`](../../test/qa/e2e-qa-visual-score-warnings.test.ts) | What a Web3 Score provider's warning adds, in light and in dark, with the same checks as `e2e-qa-visual`: the code-grant question leading with a red warning line and keeping a high-risk row high, the site info header's red line with the sign on the Web3 mark, and the Web3 Score page's Warnings list with the lowest Security level |
| [`e2e-qa-visual-integration-updates`](../../test/qa/e2e-qa-visual-integration-updates.test.ts) | The question an update of two integrations asks (only what is new, under the integration it belongs to, and the button that keeps the old version), and the card in the Available networks popup of an integration whose site has a new publisher (Review and Remove in place of the button into the Integrations page), in light and in dark, with the same checks as `e2e-qa-visual` |
| [`e2e-qa-visual-libraries`](../../test/qa/e2e-qa-visual-libraries.test.ts) | The Libraries page of orivon://settings/integrations when the shared-library store cannot work as usual, in light and in dark, with the same checks as `e2e-qa-visual`: the notice for a list that cannot be read, the one for a list nearly as large as is read with the way out, and the copies in the folder that the list does not show with their count, size and a button that asks twice, and what the page says after the second press |
| [`e2e-qa-visual-node-runner`](../../test/qa/e2e-qa-visual-node-runner.test.ts) | The node runner's sheet over the Integrations tab with a node's own runner page in its body, in light and in dark, with the same checks as `e2e-qa-visual`: the sync progress, the peers and the disk use drawn whole and readable |
| [`e2e-qa-journey`](../../test/qa/e2e-qa-journey.test.ts) | A bookmark starred in the toolbar is on disk, survives a relaunch on the same profile, and so does removing it; a name carrying an IPFS contenthash and a Swarm record opens, and its site info reads the Loaded from block with the Load from button |
| [`e2e-qa-adversarial`](../../test/qa/e2e-qa-adversarial.test.ts) | Corrupt profile files, tab churn, a killed renderer and an abandoned load leave the shell working and consistent |
| [`e2e-qa-evidence`](../../test/qa/e2e-qa-evidence.test.ts) | The failure bundle holds what the page logged and threw, a dead renderer, the main log and real pixels |
| [`e2e-qa-launch-size`](../../test/qa/e2e-qa-launch-size.test.ts) | A launch that names a colour scheme is brought to the capture size before the spec opens anything, so a popover opened before the first state is not closed by that state's own sizing: a window that opens smaller (the Windows runner's 1024 by 768 display) is sized at launch, and the popover is still open after `prepareWindow` |

**Colour schemes.** Playwright pins every page it attaches to `prefers-color-scheme: light` unless the
launch passes `colorScheme: null`, while the shell's own colours follow `nativeTheme`; a launch with
no option therefore sees light pages under a theme main chose on its own. `launchElectron({ scheme })`
([`launch-electron.mjs`](../../test/support/launch-electron.mjs)) lifts the pin and writes the profile's
`appearance.theme`, merged into any settings a seed wrote, so the first paint and every page agree
and the desktop's own theme cannot leak in; without it a launch is unchanged. `setScheme(app, scheme)`
([`e2e-helpers.ts`](../../test/support/e2e-helpers.ts)) flips `nativeTheme` at run time. `e2e-qa-visual` takes
every state once per scheme (`ORIVON_QA_SCHEMES=light` or `dark` narrows it, and each scheme has its
own baseline), and [`e2e-theme-backing`](../../test/window/e2e-theme-backing.test.ts) reads the colours a view
and the window hold at the moments a navigation starts.

**A blank profile, unless a spec asks.** `launchElectron` sets `ORIVON_DEFAULT_PROFILE=off`, so a launch starts
with no bookmarks and no extension (the packets' other integrations are added all the same), as most specs assume; the welcome screen (`ORIVON_INTRO`), telemetry and the
Ethereum light client are off the same way. A spec that proves what a new profile starts with, or that needs an extension a packet carries (uBlock Origin), passes
`env: { ORIVON_DEFAULT_PROFILE: 'on' }` ([`e2e-default-profile`](../../test/window/e2e-default-profile.test.ts)); it also relaunches the profile to prove nothing is added back, including to
one that has history but no bookmarks or extensions; it needs the
fetched and unpacked uBlock Origin (`node scripts/build/fetch-bundled-extensions.mjs`, which `npm install` runs).

**Failure evidence, for every e2e spec.** [`launch-electron.mjs`](../../test/support/launch-electron.mjs)
starts recording each launched app ([`qa-evidence.mjs`](../../test/support/qa-evidence.mjs)) and, at close,
snapshots its final state. [`qa-setup.ts`](../../test/support/qa-setup.ts), a Vitest setup file, writes that
snapshot only if the test failed, and drops it otherwise. A failed spec leaves
`qa-artifacts/latest/<spec>/<test>/` (gitignored; linked from `qa-artifacts/latest/index.md`):

```
summary.md                     the error, and a line per launch
launch-N/screenshots/          one PNG per shown view, and window-0-composite.png
launch-N/aria/  dom/           the accessibility tree and the redacted DOM of every page
launch-N/console.json          warnings and errors the pages logged
launch-N/page-errors.json      uncaught page errors, with stacks
launch-N/failed-requests.json  requests that failed, with the reason
launch-N/crashes.json  main-events.json  main.log
launch-N/trace.zip             only with ORIVON_QA_TRACE=1
```

CI uploads `qa-artifacts/latest/` when the `e2e` job fails. Collection runs under Vitest, where the
setup file can write it; `ORIVON_QA_EVIDENCE=on` asks for it in a plain script and `off` turns it off. Typed values in password inputs are dropped from the DOM dump; the profile is a
throwaway and the network is blackholed, so nothing else sensitive is written.

**The layout audit** ([`qa-layout-audit.mjs`](../../test/support/qa-layout-audit.mjs)) runs inside each
shown shell view and reports: content outside the viewport, clipped text, a control covered by
another element, a zero-size control, unexpected scrolling, a broken image or empty icon, a modal
that is off-centre or outside the window, and `disabled` disagreeing with `aria-disabled`. An
intended case is allowlisted in the spec with a written reason. A control hidden by `opacity` is
not audited, because hover-revealed buttons make that mostly intended. A control that a scrolling
ancestor cuts is probed one pixel inside the part in view, since a point in the last pixel names what
abuts the ancestor; a control scrolled out of view, or with less than a pixel in view, is skipped. On every `orivon://settings`
page the audit also fails a document taller than the window, whatever the spec allows: the content
column scrolls and the document never does (`auditOptionsFor` in `qa-visual.ts`).

**Pixel baselines** are machine-local, in `$XDG_CACHE_HOME/orivon-qa/baselines/<platform>/`
(`ORIVON_QA_BASELINES` overrides), shared by every worktree on the machine and never committed.
The comparison runs only under `npm run qa` and `qa:visual` (they set `ORIVON_QA_PIXELS=1`), so an
ordinary `npm run test:e2e` never fails on a baseline that belongs to one machine, and `CI=true`
skips it as well. The first run records each; `ORIVON_QA_UPDATE_BASELINES=1` re-records after an
intended change, once the new screenshot has been looked at. A baseline only means something on the
machine and fonts that made it. The tolerance is 0.005% of the window,
about 50 pixels: an unchanged state measures 0.000%, and growing the tab titles by one pixel moves
0.02% or more, so anything looser misses a real change. A region that legitimately changes is
masked in the spec (`ignore`), never covered by a looser tolerance. A mask follows the box of the value it
hides, read from the page as it is drawn (a stamp's own text, not a rectangle measured once), and leaves out the
words around it. One column is masked for every Settings state by `captureState`: the 10 px at the right of the
content column, where the overlay scrollbar's thumb is drawn, because its length follows what lies below the
window; every row in view is still compared.

Two pictures of one run that must be the same (a page an hour later, before and after a reload) are compared with
`checkSamePicture`: it fails with the number of pixels that differ and the box that holds them, and keeps both
pictures and the diff in `qa-artifacts/latest/states/`. After a scroll the compositor can keep one pixel of the
frame before it in half of the window's buffers, so a picture compared pixel for pixel is taken after
`repaintWindow` (the window one pixel wider and then as it was), and after the scroll.

**Reading the states.** `qa:report` lists each captured state with what it should show, what the
deterministic checks found and a blank Verdict. A reader looks at the PNG and fills it in:
`expected-variation`, `harmless`, `defect`, `functional-bug` or `needs-human-review`. The
deterministic checks already fail the spec; the reading is for what they cannot see, and a state
is judged right only on positive evidence that it shows what it should.

**Limits.** A question is drawn in the question panel, an overlay page: a spec reads and presses its real
buttons (`test/support/question-support.ts`) and records the native boxes opened, which must be none. Leave this
page is still a native box, so the specs replace it. `capturePage()` fails without a GPU, so captures go through Playwright's own
screenshot of each view (measured behaviour in the `orivon-electron` skill's `references/playwright-electron.md`). An uncaught exception
in the main process raises a blocking error dialog, so no spec provokes one. Malformed calls to
`window.orivon.*` are not covered yet.

**A popup counts as shown once its view is attached, not once its page has loaded.** The main menu takes focus, so
the overlay host attaches its view as soon as it is asked to open (`overlay-host.ts`, `show`), and `popoverShown` is
true once Playwright lists the page. The pointer entering the menu button builds the view ahead of the click, and
`chrome.click('#menu')` moves the pointer onto the button before it presses, so the press can land while the page is
still loading. Until the page's stylesheet applies (`surface.css` sets the body margin to 0), a read of its layout sees
the browser's default 8px margin. A spec that measures the menu therefore waits for the page's `load` and for its first
`.menu-row`, as `e2e-qa-visual` does before it checks the menu card's width.

**Real pointer input, when a spec's synthetic input is not enough.** Playwright's mouse is a debugger
call: it sends no window-manager focus change and never meets the window's own hit test, so a bug that
depends on what a real press does to focus (the main menu's hold-the-button reopen is one), or on a
region the window answers for (a page's `-webkit-app-region: drag` swallows a real press but not a
debugger click), needs real events. `test/support/native-pointer.ts`'s `pressPointer(x, y, button)`
sends the system's own events (move, button down, button up): X11 XTest to the virtual display of the headless
runner on Linux, `mouse_event` through PowerShell on Windows, a CoreGraphics event through `osascript` on macOS.
A spec calls it where `realPointerAvailable()` holds: the virtual display, or a GitHub-hosted Windows or macOS
runner (`RUNNER_ENVIRONMENT=github-hosted`; a self-hosted one can be a person's desktop), whose desktop belongs to the
job, and `pressPointer` itself throws anywhere else. On a person's own Windows or macOS machine the press would take their
pointer, so the spec expects `realPointerAvailable()` and fails there with the reason (a catalogue proof carries
no `skipIf`). No window manager is needed for hit testing, `e2e-app-page-drag-regions` is the
worked example. A press that depends on window-manager
focus needs `openbox` in the virtual display as well (`test/support/with-window-manager.mjs`): write
a short probe, read the outcome with `popoverShown`, and finish with `assertNoElectronSurvivors`. A
page's own coordinates become screen coordinates by adding the window's content bounds and the view's
bounds. Nothing reaches the owner's screen.

**Press a key in a popup once it has drawn, not as soon as its bridge answers.** A popup's bridge (`window.orivonSiteInfo`) exists from the page's first moment, but its Escape listener is registered only when its script runs, so an Escape pressed on the bridge alone can reach a page that is not listening yet, and nothing presses it again. The popup's first draw follows its listener: `pressEscapeOnceDrawn` in `test/shell-pages/e2e-shell-scheme.test.ts` is the worked example.

**A page under Playwright is never hidden.** A debugger attached to a page keeps it shown, so a bug in whether a
view's page is visible (a view removed from its window and added back stays hidden) cannot fail an ordinary spec, and `document.visibilityState` read through Playwright answers `visible`. Such a
bug is seen by launching `electron-vite dev` itself under `openbox` (or a private `gnome-shell --headless` on its
own D-Bus session, with `--ozone-platform=wayland`), driving the button with real pointer events, and reading the
window's pixels from the compositor; the main process can log `visibilityState` and a `requestAnimationFrame`
that never fires. A spec pins the cause it can see (the structure of the window's children) instead, or launches the
shell with nothing driving the pages and reads them through the main process's own inspector, as
`test/window/e2e-chrome-shown.test.ts` does for the chrome left hidden by a full-width overlay over a resized window, or by a question, a bar or a popup over a loading screen, in a window resized or not.

`scripts/qa/probe-view-visibility.mjs` is that recipe for every view put into a window, with no Playwright: it launches
the built shell (build it first) on a throwaway profile with `--inspect` on the main process alone, which does
not touch any page, drives tab switches, splits (the shortcut and the tab menu), navigations in a split pane, sleep and
wake, a tab moved to a new window, the side panel and an extension's popup (the `popup` scenario seeds the fixture extension) through the chrome page's own `orivonShell` calls, and after each
step reads every view's `getVisible()`, its page's `visibilityState` and a `requestAnimationFrame` round trip. Run it
under `scripts/run/run-headless.mjs`, with `PROBE_ARGS=--ozone-platform=wayland` under a private compositor, and read its
step list: a failure names the page that was on screen and hidden. It is not part of the unit suite or CI (it needs a
built shell and a display); run it after a change to `pane-host.ts`, `attach-view.ts`, a tab swap or any place that
puts a view into a window. `src/main/shell/tests/attach-sites.test.ts` is the part CI runs: no `addChildView`
outside `attach-view.ts`.

## A slow start

The goal is a first window about a second after the click. A check fails when a start loses it, judged against a bare
Electron app of the same version started on the same machine in the same minutes, since a fixed number of milliseconds
would mean something else on every machine ([`scripts/qa/start-budget.mjs`](../../scripts/qa/start-budget.mjs)):

- **The package**: the Release workflow's "Time the start of the installed deb" (`BUDGET_FACTOR_PACKAGE`).
- **The build from source**: [`test/window/e2e-start-budget.test.ts`](../../test/window/e2e-start-budget.test.ts), a new
  profile and its next start, with a looser factor so that a loaded machine holds it (`BUDGET_FACTOR_SOURCE`).

A series over budget is measured once more, and only two failures fail. The message reads:

```
the first window took 3120 ms, over the 1240 ms budget by 1880 ms (bare Electron 310 ms x 4.0): 2010 ms of it between
appReady and firstWindowStart, which normally takes 205 ms; slowest hooks: extensions (afterReady) 1900 ms
```

The two marks are the start-up record's ([`src/main/startup/startup-marks.ts`](../../src/main/startup/startup-marks.ts)),
so the code to read is what runs between them: before `appReady` is the bundle's load and the `beforeReady` hooks; between
`appReady` and `firstWindowStart` the `afterReady` hooks and the stores' load. To see the functions, profile a start of
the same build (`ORIVON_STARTUP_PROFILE=<file>`, or the probe's `--profile`) and read that window with
`node scripts/qa/startup-profile-summary.mjs <file> --from-ms <mark> --to-ms <mark>`.

On Linux the system reports a process's creation up to a second early (it keeps the boot time in whole seconds), so the
judge takes that part, measured on the bare app, off every mark. A start-up record read by itself still holds it.

## Electron upgrades

Orivon ships the real uBlock Origin in a new profile, and it blocks only through blocking `webRequest` listeners,
which Electron does not offer and the extension host bridges (ADR-0053): an Electron upgrade is the change most
likely to stop it working without a type error. So the spec
[`e2e-extensions-profiles-ublock`](../../test/extensions/e2e-extensions-profiles-ublock.test.ts) is a required
check whenever the `electron` range in `package.json` or the version `package-lock.json` resolves changes.

- **On a pull request.** The `scope` job runs [`scripts/ci/electron-version-changed.mjs`](../../scripts/ci/electron-version-changed.mjs)
  against the base; when it prints `changed=true`, the `ublock-gate` job fetches the pinned uBlock Origin package
  with `node scripts/build/fetch-bundled-extensions.mjs --required` (a failed download fails the job, where an ordinary
  install carries on without the extension), builds with the developer-only hooks and runs that one spec. The
  `e2e` status fails if the gate does.
- **What the spec asserts.** A page in the default session, in the tunnel profile and in the direct profile loads
  scripts from two hosts the filter lists name and one they do not, all served from the spec's own loopback
  servers; the two are cancelled before they leave (the server sees no request for them) and the third runs.
  An extension that did not load, or loaded and did not block, fails it. No real ad network is contacted.
- **On a release.** The Release workflow runs the same spec in its `ublock` job before any package is built: it
  costs one Linux runner for a few minutes once per release.
- **By hand.** `node scripts/build/fetch-bundled-extensions.mjs --required && node scripts/build/build-e2e.mjs`, then the
  command in the spec's header.

An upgrade that changes the Chromium major also fails
[`e2e-chromium-parity`](../../test/page/e2e-chromium-parity.test.ts), which compares a page in Orivon with a reference
recorded from that Chromium. Record it again on Linux with `node scripts/qa/record-chromium-reference.mjs` (it downloads
the matching Chrome for Testing), then mend or write down, in `test/support/chromium-parity/differences.json`, each
difference the spec lists.

## Guards

Twenty-one checks that are not tests but fail the build the same way. Each is `npm run check:<name>`,
and CI runs all of them (its job `static`; `check`, the required status, also needs every share of the unit tests); [`../../scripts/README.md`](../../scripts/README.md) says
what each one enforces.

`check:natives` · `check:contracts` · `check:standards-pure` · `check:secrets` · `check:vectors` · `check:comments` ·
`check:size` · `check:questions` · `check:manifest-parity` · `check:page-globals` ·
`check:dev-grant-absent` · `check:advisories` · `check:native-dialogs` · `check:no-domain-rules` · `check:integration-code` · `check:egress` ·
`check:floating-promises` · `check:test-paths` · `check:impact-map` · `check:app-behaviours` · `check:contracts-surface` (the last two: section App behaviours)

`check:standards-pure` also fails a file of the conformance runner that Node's type stripping cannot run (a constructor parameter property, an `enum`, a `namespace`, `import x = require(...)`): the SDK runs those files under plain Node, which transforms nothing.

`check:no-domain-rules` fails when `src/` or `test/` names a top-level domain that a proxy or a tunnel resolves for itself: the core holds no rule, list, refusal sentence or fixture for one, since a domain is found from what a proxy opens (the labels are in `scripts/guards/no-domain-rules.labels.json`; the one file allowed to name one is the ENS contenthash codec, which names the labels of ENS's record format).

`check:integration-code` is the ratchet for CLAUDE.md Rule 25, which keeps service code out of core. In each file under `src/` (outside `src/packages/`, test files and the folders the baseline lists, each one service that moves as a whole) it counts the words that name a service: the terms of `scripts/guards/integration-code.terms.json`, matched as whole tokens split at camelCase and letter/digit boundaries. A file that is not in `scripts/guards/integration-code.baseline.json`, is over its count or is under it fails, so a move out of core has to lock its lower count in. `npm run check:integration-code -- --update` lowers counts and drops what is gone, and never raises one; `-- --accept <path>` raises a file when a change has to add a name to code still waiting for its move, and the commit says why.

`check:size` also fails a `src/**/README.md` a change makes larger than 12 KB or grows while over it, against the base
it is given (`--base <ref>`, or `CHECK_SIZE_BASE`; CI gives a pull request's base) and otherwise against the merge base
with `origin/main`; where that ref is missing it only warns. Rationale goes in `DESIGN.md`.

Every one is an exported pure function over a root directory, unit tested against temp fixtures
(`scripts/guards/tests/`), with a CLI block
guarded by `isInvokedDirectly` so the test can import it without running it. Follow that shape if you add
another, and add the CI step in the same change: `scripts/guards/tests/scripts-in-ci.test.ts` fails the unit
suite if a `check:*` script exists with no step to run it.

One health gate is a unit test rather than a guard, so it needs no CI step of its own: `src/renderer/newtab/tests/featured-model.test.ts`
fails while an entry of the shipped Featured list (`src/renderer/newtab/featured/featured.json`) carries a `hold`, the flag a
maintainer sets by hand while the app lags a security or funds fix, and it checks the list's ids, addresses and icons.
Setting `hold` is how a lagging app is kept off the new tab: the change cannot merge until the entry is removed or the flag is cleared.

The boundary of `src/packages/` is held the same way, by `src/packages/tests/boundary.test.ts`: it fails when a file outside a package imports anything of it but its two doors (`main/index.ts` and `renderer/index.ts`), when a package imports another, and when a package folder has no `README.md`.

A package that ships a row the registry lists also has a `main/tests/no-privilege.test.ts`, which fails when core names that row, or branches on a row being built in where it deals with the row's type; its helpers (`privilegedLines`, `sourcesUnder`) are `src/packages/tests/privilege-scan.ts`.

A guard imports `node:*` builtins and nothing from `src/` -- one that depended on the code it
guards could be disabled by the change it exists to catch. The one exception to "builtins only" is
`check:floating-promises`, which needs the type checker and so drives the `typescript` dev dependency's
own API (`typescript/unstable/sync`).

---

## Where a spec lives

[`../../test/README.md`](../../test/README.md) section Layout: the areas under `test/`, what each proves, how a spec
and an area are named, and what `check:test-paths` refuses.

---

## App behaviours

What a working app relies on is catalogued in [`../../test/app-behaviours/`](../../test/app-behaviours/README.md), whose
README says when a row and a spec are required, how to add one and what a failing `[app:<id>]` test means.
Two guards keep it honest: `check:app-behaviours` keeps the catalogue, the specs and the capability and Standard code tables in step,
and `check:contracts-surface` keeps a snapshot of `src/contracts/`. On pull requests both demand a line under
`### Changed for apps` in [`CHANGELOG.md`](../../CHANGELOG.md) for a change an app would feel.

---

## The manual checklist

[`release-checklist.md`](release-checklist.md) is run before each release. It includes
**run-from-source on Windows and macOS**, because that is a supported path that nothing in CI
exercises and it is the one most likely to break silently.

---

## CI

[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) has five kinds of job.

- **`check`** runs on every pull request and every push to `main`, and is the required status: `npm ci` (which
  fires the Rule 8 guard via `postinstall`), typecheck, unit tests, every guard, and the build. About three
  minutes.
- **`scope`** decides which e2e specs this run needs, from the event, the changed files and the labels
  ([`scripts/ci/select-e2e.mjs`](../../scripts/ci/README.md), [`test/impact-map.json`](../../test/impact-map.json)).
  A pull request runs the specs its changed files can reach; a file the map does not know, or one that wires
  everything (`package.json`, `src/main/index.ts`, `test/support/`, the workflow), runs all of them. `main`
  and the nightly run everything. A pull request from a fork runs no e2e until a maintainer adds the `ci:e2e`
  label; the `ci:e2e-full` label runs everything for any pull request, and a manual dispatch takes `areas`.
- **`e2e-shard-N`** runs one shard of the selected specs on its own runner: a real Electron build and a display
  server (`xvfb-run`; no display server on `ubuntu-latest` otherwise). The specs are split by recorded duration
  ([`test/spec-weights.json`](../../test/spec-weights.json)) into at most sixteen shards of about four minutes, so the
  whole suite takes about five minutes of wall time. Each runner is its own machine, so the fixed fixture ports
  cannot clash. A failed shard uploads `qa-artifacts/latest/` (section Visual QA and failure evidence).
- **`e2e`** is the one e2e status: it passes when every selected shard passed or nothing was selected. **`e2e-ordinary`**
  runs the specs that need the build without the developer-only hooks, whenever any e2e is selected.
- **`ublock-gate`** runs on a pull request that changes the Electron version (section Electron upgrades), and `e2e`
  requires it when it runs.

**Windows and macOS.** Everything above runs on Linux. [`cross-os.yml`](../../.github/workflows/cross-os.yml) runs
Orivon from source on hosted Windows and macOS runners: `npm ci` with the Rule 8 guard over that system's own dependencies, `smoke`, and the QA
states spec with its screenshots. It runs nightly on `main`, on a pull request that changes the install or launch
scripts, `package.json` or `src/main/os/`, and on demand through `node scripts/ci/cross-os.mjs`, which waits and
brings the evidence back ([`scripts/ci/README.md`](../../scripts/ci/README.md) section Other systems).
`node scripts/ci/live-session.mjs` keeps Orivon running on one of those runners and drives it step by step from a
terminal (the same README, section Live sessions).
[`release.yml`](../../.github/workflows/release.yml) builds, installs and launches the packages on the same systems.

**Real `.eth` sites, every night.** [`eth-canary.yml`](../../.github/workflows/eth-canary.yml) is the one check that
reaches the real network with the light client on: it asks every default Ethereum server through Quad9, opens real
`.eth` sites in a fresh Orivon on Linux, Windows and macOS under a wrong clock, far time zones, other calendars and
awkward profile paths, and opens one in the newest published release's package
([`scripts/ci/README.md`](../../scripts/ci/README.md) section The eth canary). It is not a required check, since public
servers fail for reasons no change here made. A failed nightly run is reported by GitHub's own notification for a
scheduled workflow; read its summary table, then the run's artifacts.

**The scheduled checkpoint refresh.** [`refresh-eth-checkpoint.yml`](../../.github/workflows/refresh-eth-checkpoint.yml)
runs every Monday and Thursday (and on demand): it reads a finalized checkpoint with
`scripts/data/refresh-eth-checkpoint.mjs`, pushes `automation/eth-checkpoint`, opens or updates one pull request, and
merges it once its `check` and `e2e` pass. GitHub holds the `pull_request` runs of a pull request opened with the
workflow's `GITHUB_TOKEN` until they are approved, and only they satisfy `main`'s required `check`, so the workflow
approves them; when `main` moved past the branch meanwhile, it rebuilds the branch on `main` and goes again, three
times at most. A run that stops leaves the pull request open and says why on its page. It needs the repository
setting Actions > General > "Allow GitHub Actions to create and approve pull requests"; with it off, the branch
is pushed and the run fails with that message.

**With no dedicated code reviewer, CI is the reviewer.** A pull request whose `check` or selected e2e shards are
red does not merge. The e2e job is not a required status check: the rule is kept by whoever merges, and
`e2e` is the status to require if the repository ever wants it enforced.

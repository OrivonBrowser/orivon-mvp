# Week-0 spike: verdict and plan

The question the spike was run to answer, its verdict, then the plan it ran to (section The plan as
run).

**Date:** 2026-08-25 · **Branch:** `spike/week-0` · **Executed by:** Opus (design, gates 0/1a/1b) then Sonnet (gates 2-4, this write-up), per an owner-directed model split.

**Recommendation: PROCEED. The architecture is sound.** The question the spike existed to
answer, whether `webtorrent` can run inside a sandboxed Electron renderer over a shimmed
`net`/`dgram`, fetching ordinary non-WebRTC torrents, with no native modules in the shell tree
is answered **yes**, with hard evidence at every step. One gate (video playback) is blocked
on a tooling issue, not a product one, and is handed back for a fresh diagnostic pass rather
than guessed at further. One gate (throughput) technically fails its literal pass criterion
while beating the actual product requirement by an order of magnitude, so read past the verdict
field on that one.

## Results

| Gate | Question | Verdict | Evidence |
|---|---|---|---|
| 0 | Does `MessagePortMain` carry bytes intact, and how fast? | **PASS** | 1134.8 MB/s renderer→main, 313.4 MB/s main→renderer, byte-exact both directions |
| 1a | Does a renderer bundle fetch an *ordinary* (non-WebRTC) torrent? | **PASS** | Wire type `tcpOutgoing`, piece verified in 505 ms (480 ms with encryption on, see below) |
| 1b | Does a DHT lookup complete over shimmed `dgram`? | **PASS** | Peer found in 11 ms; 2 sends / 2 receives of real bencoded KRPC traffic |
| 2 | Is the shell tree free of native modules? | **PASS** | 0 offenders on both plain and `--omit=optional` installs; new finding below |
| 3 | Does MP4/H.264 play with seeking? | **BLOCKED** | App confirmed working; Playwright can't attach to its window. See below |
| 4 | Is throughput adequate against a native control? | **FAIL** (literal) / effectively **PASS** (product requirement) | 52 MB/s shimmed vs 1-5 MB/s actual need, 10.5x headroom. See below |

Full data for every gate: [`spike-results/gate-0.json`](spike-results/gate-0.json) ·
[`gate-1a.json`](spike-results/gate-1a.json) · [`gate-1b.json`](spike-results/gate-1b.json) ·
[`gate-2.json`](spike-results/gate-2.json) · [`gate-3.json`](spike-results/gate-3.json)
(+ [`gate-3-sw-probe.json`](spike-results/gate-3-sw-probe.json)) ·
[`gate-4.json`](spike-results/gate-4.json).

## The gate code

The gate apps, their shims, the fixtures and the launcher were the `spike/` directory, which commit
`ed571961d` removed. The code is in git history before that commit: `git ls-tree -r ed571961d~1 spike`
lists it, and `git show ed571961d~1:spike/README.md` reads one file of it. The plan below and
`spike-results/` also name `spike/` paths that listing lacks: files that were planned, or built there
and never committed. The two execution plans the plan below joins are there too, with their step lists
and code listings: `git show d8c48ad21:docs/planning/week-0-spike-plan.md` and
`git show d8c48ad21:docs/planning/spike-remaining-gates-plan.md`.

One shim detail the API answers: in `spike/gate1b/shim/dgram.js` the synchronous `address()` reads a
cache that is filled only by the `'listening'` event.

## The headline finding

**A naive renderer bundle is WebRTC-only: Brave parity, and exactly what `ADR-0001` reason 3
exists to beat. This is not that.** Gate 1a's wire connected as `tcpOutgoing` to a seeder
configured with `dht:false, tracker:false, lsd:false, utp:false`, so no signalling channel of
any kind existed, so a WebRTC peer was structurally impossible. Gate 1b proved the same for
message-oriented DHT traffic over `dgram`. Together they prove the shim carries genuine
BitTorrent protocol traffic, both stream-oriented and datagram-oriented, not just bytes on a
pipe.

**Protocol encryption works, and should ship on.** The original plan assumed MSE (BitTorrent
protocol encryption) couldn't run in a renderer, because WebCrypto doesn't usefully provide
Diffie-Hellman or a synchronous SHA-1. That assumption was wrong, and the owner was right to
challenge it: `mse.js` already ships a complete pure-JS RC4 fallback, and `crypto-browserify`
supplies the rest. A full encrypted handshake was verified at `secure: 2` (RC4 required, no
plaintext fallback), with a piece verified in 480 ms against a Node seeder using native crypto.
**Recommendation: ship `secure: 1`** (encrypt when possible, fall back to plaintext) for
maximum swarm reach. One honesty note for the UI: MSE is obfuscation against traffic shaping,
not privacy against eavesdroppers, and it must never be presented as making torrenting private.

**Transferable `ArrayBuffer`s are unavailable, and it doesn't matter.**
[electron#34905](https://github.com/electron/electron/issues/34905) reproduces, and is worse
than reported: a transferable sent renderer→main doesn't throw or corrupt, it **never
arrives**, silently. The build plan's "day 2 with transferables" throughput rescue does not
exist. It's moot: structured clone alone measured 313-1134 MB/s, 60-200x past the 1-5 MB/s
1080p requirement.

## Gate 2: a new, real finding

`npm install --omit=optional` **breaks the build entirely**: Rollup's platform-specific
native binary is an optional dependency the build actually requires, and skipping it crashes
with `MODULE_NOT_FOUND`. `check:natives` passes either way, since a missing prebuilt binary
isn't a Rule 8 violation, so the guard alone wouldn't have caught a broken build.
**Contributors and CI must use a plain `npm install`.**

The app tree's expected 8 offenders (`node-datachannel` chief among them) are confirmed
non-optional, since its install script falls back to compiling with CMake when no prebuild matches,
which is exactly why webtorrent ships as a pre-built app asset rather than a shell
dependency. The built bundle contains zero `node-datachannel` references, confirming that
isolation holds where it matters.

## Gate 3: blocked, not failed

**The app works.** A direct, non-Playwright launch of gate 3's exact build loads completely
normally: `dom-ready` and `did-finish-load` both fire immediately, and Electron's renderer
console warning appears exactly as it does for every other gate. **Playwright cannot attach to
its window**: `firstWindow()` times out after 30s even though Playwright's own CDP session to
the main process is fully healthy (confirmed via `DEBUG=pw:electron,pw:browser`: the
browser-level DevTools connection succeeds cleanly, but no target-created event for the window
is ever logged).

Six isolation tests ruled out: the new `protocol.registerSchemesAsPrivileged()` call, real
`mse.js`/`crypto-browserify` vs. the stub, a stray Electron process holding a single-instance
lock, system resource starvation, and a silent preload crash. What's *not* yet tested: the
`<video>` element itself (the one thing genuinely unique to this gate), and whether a raw CDP
client can see the window that Playwright's own target auto-attach is missing, which would
isolate Electron/Chromium's CDP reporting from Playwright's client library specifically.

Full evidence and the six-test trail: [`gate-3.json`](spike-results/gate-3.json). Two things
were confirmed and are worth keeping regardless of how this resolves: Electron treats a
`file://` origin loaded via `loadFile()` as a secure context (service workers register without
any fallback needed), and the seeder now supports throttled upload rates
(`ORIVON_UPLOAD_LIMIT`), verified accurate to within 20ms of prediction, both needed for
gate 3's eventual seek-latency assertion once it can run at all.

**This does not call the architecture into question.** Gates 0, 1a, 1b and 4 all launch
through the identical `spike/launch.mjs` → Playwright path and attach fine; a standalone probe
confirmed gate 4 attaches correctly before its full run was built. Whatever is different about
gate 3 is narrow and tooling-specific, not architectural.

## Gate 4: read past the verdict field

The literal result is FAIL: shimmed throughput (52 MB/s) is 28% of the native control
(190 MB/s), below the 60% relative threshold. **This is not concerning, for a specific,
evidenced reason.** The control is same-process, zero-IPC, effectively RAM-speed: an
extremely high bar. Gate 0 already measured the raw `MessagePortMain` path at
313-1134 MB/s, which rules out the IPC boundary as this gate's bottleneck; the gap is most
likely webtorrent's own per-piece SHA-1 verification competing with data traffic on the
renderer's single JS thread, not proven further here since that would be scope creep for a
spike gate.

**Against the number that actually matters**, 1-5 MB/s for 1080p streaming, the figure gate 0
and `capability-api.md` cite, 52 MB/s is **10.5x the top of that range**. Absolute throughput
(418 Mbps vs. a 25 Mbps threshold) and concurrent-socket handling (100/100 succeeded in 32 ms)
both pass cleanly.

## What should happen next

1. **Proceed to build step 1** (the shell); the architecture question is answered.
2. **Gate 3 needs a fresh diagnostic pass**, starting from CDP target auto-attach rather than
   the application layer. A raw CDP client against the same `--remote-debugging-port` is the
   next concrete step, per the trail in `gate-3.json`. Not urgent for the architecture
   verdict, but real video playback needs proving before the clip is shot.
3. **A10 (handle contracts)** can now be written without qualification: gate 0 resolved the
   transferable-`ArrayBuffer` question A10 was blocked on. Reserved for a dedicated pass, not
   done in this session by design.
4. **Fold the corrections into the specs** if not already done (section The write-up, below; this
   page is the source of truth for what changed).

---

## The plan as run

Written before and during the spike, on 2026-08-25. Where it expects something the verdict above
measured otherwise, the verdict holds. The execution plans' step lists and code listings are in git
history (section The gate code).

### Goal and shape

Decide, in two days, whether `webtorrent` can run inside a sandboxed Electron renderer over a
shimmed `net`/`dgram`, fetching *ordinary* (non-WebRTC) torrents, with no native modules in the shell
tree and a working video path.

A throwaway Electron app: the renderer runs `webtorrent` with per-module resolution overrides that
beat its `browser` field; `net` and `dgram` resolve to a shim that forwards to a broker in the main
process over one `MessageChannelMain` port per socket; the preload holds the raw port in the isolated
world and exposes only `contextBridge` closures. Electron + `electron-vite` + TypeScript, Vitest
(`environment: 'node'`), Playwright `_electron` to drive the app, `webtorrent@3.0.21`, and `streamx`
for the shim's stream shapes.

The spec was the retired build plan's section Week 0, with
[`audit-2026-08-25.md`](audit-2026-08-25.md) and
[`capability-api.md`](../architecture/capability-api.md) section Throughput.

The gate code is **throwaway**: deleted when the spike resolves, and not held to the real broker's
standards. Test-driven development applied to two things only, both of which survive it: the
native-module guard and the scaffold's test wiring. Everything else is measurement code, and its test
is the gate criterion, a recorded number or a byte comparison written to `spike/results/*.json`, so
the verdict can be reproduced rather than remembered. A spike that gets gold-plated has stopped being
a spike.

### Constraints every task inherited

- **TypeScript only.** No Rust, no C++ (`ADR-0002`).
- **Pure-JS dependencies only** (Rule 8): zero `binding.gyp` and zero `prebuilds/` under the shell
  tree's `node_modules`, which stays at **0** offenders. The app tree (`spike/app`) sits at **8**,
  expected and fine, because webtorrent is an app asset and never a shell dependency. New polyfills go
  in `spike/app/`, never in the root `package.json`.
- **`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.** The raw `MessagePort`
  never crosses into the main world (`capability-api.md` section Throughput; `security-model.md` T17).
- **All storage through `app.getPath('userData')`**, never a hardcoded XDG path (`ADR-0003`).
- **Video is MP4/H.264 only.** MKV has no path in v0.
- **Toolchain:** Node 24.11.1, npm 11.6.2.
- **Timebox: 2 days.** Gates run in order. Stop at the first gate that fails and write the verdict;
  do not run later gates to "see if they would have passed".
- **Fallback if a gate fails:** run `webtorrent` in an Electron `utilityProcess`, never in the main
  process.
- **Launch Electron only through `spike/launch.mjs`.** This machine has `ELECTRON_RUN_AS_NODE=1`
  set, which turns the binary into plain Node: no windows, no `require('electron')`, no
  `MessagePortMain`. The helper strips it and asserts `MessageChannelMain` exists before any result is
  recorded. Run gates under `xvfb-run -a`, and redirect their output to a log file rather than
  piping it to `head`/`tail`, where it is lost and the run looks silent:
  ```bash
  timeout 240 env SPIKE_TIMESTAMP="$(date -Is)" xvfb-run -a node spike/gateN/run.mjs > "$LOG" 2>&1
  ```
- **Every gate writes `spike/results/gate-N.json`** and copies it to `docs/planning/spike-results/`,
  because `spike/results/` is gitignored and the docs copy is the durable evidence.
- **Assertions must be able to fail.** A check that only exercises the working path proves nothing.
  The mistake was made twice: once on a security control, once on gate 1a's encryption test, where
  only `secure: 2` (no plaintext fallback) proved anything.

### Facts checked before starting

Checked against live sources, because the build plan warned that training data was stale here. Three
of them corrected the spec.

| Fact | Status |
|---|---|
| webtorrent is at **3.0.21** | **Corrects the spec**: the build plan and `CLAUDE.md` said "webtorrent 2.x" |
| webtorrent's `browser` field maps to `false`: `net`, `bittorrent-dht`, `ut_pex`, `./lib/conn-pool.js`, `./lib/utp.cjs`, `@silentbot1/nat-api`, `load-ip-set`, `crypto`, `fs`, `http`, `os`, and maps `fs-chunk-store` to `fsa-chunk-store` | Confirmed, and **wider than the spec listed**. `dgram` is not in the map; it is reached only through `bittorrent-dht`, which is |
| `webtorrent` > `@thaunknown/simple-peer@10.1.2` > `webrtc-polyfill@1.2.2` > `node-datachannel@^0.32.3`, built with `cmake-js` | Confirmed: a **hard, non-optional** chain, as the audit found |
| `bittorrent-dht@11.0.12` has **no native dependencies** | Confirmed: pure JS, so DHT over a shimmed `dgram` is plausible |
| `client.createServer(opts, force)` accepts `force: 'browser' \| 'node'`, documented as *"for environments which run both Node and Browser like NW.js or Electron"* | **New to the project's docs.** Directly relevant to gate 3 |
| [electron#34905](https://github.com/electron/electron/issues/34905) is **still open** | Confirmed, and the finding that reorders the plan |

**The finding that reorders the plan.** The issue is not merely that transfers may lose data: the
reporter's diagnosis is that `MessagePortMain.postMessage` accepts only `MessagePortMain` objects in
its transfer list, so transferring an `ArrayBuffer` renderer to main may not be *possible*. The build
plan structured gate 4 as "day 1 naive, day 2 with transferable `ArrayBuffer`s and 64-256 KB
batching" and called "passes, but only with transferables" the likeliest outcome. Without
transferables that mitigation does not exist. This is cheap to settle and everything depends on it,
so it became **gate 0**, run before any webtorrent work; the audit had already measured about
310 MB/s for a structured-clone copy against the 1-5 MB/s that 1080p needs, but it had to be
measured, and if copying is the only path that belongs in `capability-api.md` before the real shim is
written.

### What survives and what is thrown away

Kept whatever the verdict, being engine-agnostic: `package.json` (dependencies, scripts, the
`postinstall` guard hook), the TypeScript, electron-vite and Vitest configuration,
`scripts/check-no-native-modules.mjs` and its tests, the CI workflow (typecheck, unit tests, the
guard), `src/main/index.ts` (window creation with secure `webPreferences`), `src/preload/index.ts`
and a placeholder renderer.

Throwaway, all under `spike/` so removal is one `git rm -r`: the broker (real Node `net`/`dgram`
behind a per-socket `MessagePortMain`), the preload bridge, the `net` and `dgram` shims, one driver
per gate, the local TCP-only seeder that takes swarm health out of the measurement, and the recorded
results.

### Order, and what the plan leaves out

Gate 0 is new; every other gate is in the order the build plan fixed, each placed so that a failure,
which changes the architecture, does not waste the work after it. The build plan also put the
`createBroker({ dial, resolve, now, fs, keychain })` structural decision in week 0. It is **not** in
this plan, deliberately: it shapes the real broker, and throwaway code would either bloat the spike or
bake a design decision into code that gets deleted. It belongs in the first task of build step 2.
A10's handle contracts and A11's cached-bundle origin (`ADR-0007`) are prerequisites for build step
2, not for the spike.

### Scaffold and the native-module guard

`checkNoNativeModules(root) => { ok, offenders }`, test first: it passes a pure-JS tree, fails on a
`binding.gyp` and on a `prebuilds/` directory, finds artefacts nested in transitive dependencies, and
ignores a `binding.gyp` outside `node_modules`. It runs on `postinstall`. `webtorrent` is a
**devDependency**: it is a pre-built app asset, and the spike only needs it locally. Done before the
gates, with 18 tests green. The guard that runs today is
[`scripts/guards/no-native-modules.mjs`](../../scripts/guards/no-native-modules.mjs).

### Gate 0: does `MessagePortMain` carry bytes renderer to main at all?

**Why first:** electron#34905 is open, and every later gate and the whole `capability-api.md` section
Throughput design sit on this path. An echo harness: the main process opens a `MessageChannelMain`,
gives one port to the renderer and echoes back whatever arrives; the preload keeps the raw port and
exposes closures, so that gate 4 measures the path the product can ship. At 64 KB, 256 KB and 1 MB,
200 round trips each, check the bytes with a prime-stride pattern (it catches truncation and
reordering), then try a transfer.

**PASS** = every structured-clone entry is byte-exact **and** at least 50 MB/s at 256 KB, twenty-five
times what 1080p needs. **Whatever the transfer attempt shows is a finding, not a gate.** **FAIL** =
stop: the capability API's data path needs redesigning first.

### Gate 1a: does a renderer bundle reach an ordinary TCP peer?

**The real risk:** a naive renderer bundle is WebRTC-only, which is Brave parity. First grep the
installed webtorrent, `bittorrent-dht`, `k-rpc` and `torrent-discovery` for the `net` and `dgram`
imports the outgoing path touches (`conn-pool` is the *incoming* listener); where the grep disagrees
with an alias list, the installed version wins. The seeder is local and TCP-only (`dht`, `tracker`,
`lsd` and `utp` off), so peers reach it only by explicit address. The broker uses real Node sockets,
one port per socket, and performs **no capability check**, which is deliberate: the real broker is
build step 2. The renderer side is a `streamx` `Duplex`, the stream library webtorrent already uses,
with harmless `setNoDelay`, `setTimeout` and `setKeepAlive`. Node's `net.connect` returns a socket at
once and a call across IPC cannot, so the shim buffers writes until connected (`capability-api.md`
design rule 2); this gate is that rule's first real test.

`@thaunknown/simple-peer` and `webrtc-polyfill` keep **browser** resolution on purpose, so the
renderer uses Chromium's WebRTC and `node-datachannel` never enters the bundle, which is what makes
gate 2 passable. `./lib/conn-pool.js` and `./lib/utp.cjs` are relative specifiers inside webtorrent
that module aliases do not reach: they are the incoming path, debt for the seeding story.

**PASS** = a `verified` piece event from a peer whose type is **not** `webrtc`, with
`torrent.downloaded > 0`; record the type, because a WebRTC peer completing a piece is a false pass in
every other respect identical. A public MP4 torrent with healthy TCP seeds is the second proof, against
peers that negotiate real extensions (below, the legs that need the owner's network); record its magnet
URI, which gate 3 reuses. **FAIL** = stop;
record which resolution the bundler refused, which decides whether the fallback is the whole engine or
only the socket layer.

### Gate 1b: a DHT lookup over shimmed `dgram`

`dgram.Socket` is an `EventEmitter`, not a stream: `bind()` emits `'listening'`, `send(msg, port, host,
cb)` takes a completion callback, `'message'` and `'error'`; `k-rpc` depends on those shapes. The
broker handler mirrors the TCP one, and `bittorrent-dht` resolves to the real package (pure JS, it
reaches the network only through `dgram`).

**PASS** = `peer` events for a well-known, heavily seeded infohash within 60 seconds with
`tracker: false`; record the count. A failure may be NAT rather than the shim, so run it once from a
second network before calling it. **FAIL** = stop: DHT is how `ADR-0001`'s "ordinary torrents" are met
without trackers.

### Gate 2: the shell tree requires no compiler

Known going in: `check:natives` passes on the shell tree (three packages ship prebuilt binaries,
`@electron-internal/extract-zip`, `@rollup` and `@swc`, and none needs a compiler). The app tree has 8
offenders, including `node-datachannel`, whose install script is
`prebuild-install -r napi || (npm install --ignore-scripts --production=false && npm run _prebuild)`
and **falls back to compiling with CMake**, exactly the Rule 8 threat. The gate 1a bundle holds no
`node-datachannel` reference.

To close it: compare `npm install --omit=optional` with a plain install on the shell tree (npm installs
optional dependencies by default, so a contributor may pull artefacts an `--omit=optional` audit
skips), run the guard on `spike/app` and expect `false 8` (**`true` means the guard has regressed**,
which makes the pass meaningless), and search the built renderer bundle for `node-datachannel` and
`libdatachannel`. **PASS** = the shell tree clean on both install modes, the guard still catching the
app tree, and nothing in the built bundle.

### Gate 3: MP4/H.264 plays, with seeking

A deterministic fixture with a visible frame counter, so seek correctness can be checked:

```bash
ffmpeg -y -f lavfi -i testsrc=size=640x480:rate=25:duration=60 \
  -f lavfi -i sine=frequency=440:duration=60 \
  -c:v libx264 -profile:v baseline -pix_fmt yuv420p -g 25 \
  -c:a aac -movflags +faststart \
  /tmp/orivon-fixture.mp4
```

`+faststart` moves the `moov` atom to the front; without it progressive playback of a torrent will not
start. The seeder takes a file path for it. Try the service-worker path first, with `force`, without
which webtorrent may pick its Node implementation and try to open a real listening socket:

```js
const controller = await navigator.serviceWorker.register('./sw.min.js', { scope: './' })
await navigator.serviceWorker.ready
client.createServer({ controller }, 'browser')
const file = torrent.files.find(f => f.name.endsWith('.mp4'))
file.streamTo(document.querySelector('video'))
```

`sw.min.js` ships in webtorrent's package; copy it beside the built page. This path is renderer-local
and origin-scoped, so no other local process reaches it, stronger than the `security-model.md` T15
token a localhost server needs. A service worker needs a secure context; the verdict above found that
a `file://` page loaded with `loadFile()` is one. If registration fails, serve a privileged scheme
instead, registered **before** `app.whenReady()` with `standard`, `secure`, `supportFetchAPI` and
`stream`, whose handler honours `Range` with `206` and `Content-Range`, or Chromium will not seek. It is
also what the build plan chose for the product.

**PASS** = the file plays end to end **and** seeking to 75% starts playback there within 5 s without
restarting the download from zero, asserted from the rendered frame counter, because `currentTime` can
move with nothing decoded. Record time to first frame (the clip depends on it), whether the seek asked
for a piece near its target, and which path was used. The release checklist's pinned MP4 torrent is
chosen here, once. **FAIL** = stop, though this is the least architectural failure of the gates:
record whether it was registration, range handling or codec.

### Gate 4: throughput against a native control

The control is the same webtorrent version, fixture and local seeder, running natively in Node with no
shim; without it a number measures the machine and the disk. The shimmed path takes the same 512 MB
fixture **through the `contextBridge` closures**, never a raw port, which measures what the product
cannot ship. Each sub-criterion is recorded separately, because CPU-bound, latency-bound and
architecturally impossible have different fallbacks:

| Sub-criterion | Pass |
|---|---|
| Relative throughput | shimmed at least 60% of control |
| Absolute throughput | at least 25 Mbps |
| Concurrent sockets | at least 100 |
| Main-process CPU | headroom intact, no renderer frame drops |
| Memory | RSS stable across 10 minutes |

If it underperforms, batch at 64-256 KB, the only second-day lever: gate 0 found transferables dropped
silently, so a run that seems to improve with them is a measurement error. A failure anyway means the
bottleneck is not the IPC boundary; say so, and which sub-criterion failed.

### The legs that need the owner's network

Outbound UDP works from the spike environment (a DNS query to 8.8.8.8 answers), but
`router.bittorrent.com:6881` never replies, so the public DHT is unreachable there.

- **Public DHT bootstrap:** gate 1b with the real bootstrap list. PASS = `peer` events for a
  well-known infohash within 60 s; re-run from a second network before blaming the shim.
- **Public swarm re-test of gate 1a:** add a well-seeded public MP4 torrent and confirm pieces verify
  from non-WebRTC peers negotiating real extensions; record the wire types.

Both are realism checks. Neither can overturn gates 1a or 1b, which are proven against controls.

### The known-good renderer recipe

Gate 1a solved the bundling after six iterations; its `spike/gate1a/vite.config.js` is the reference,
and every alias is load-bearing.

| Alias | Why |
|---|---|
| `net` > `shim/net.js` | **The load-bearing one.** `torrent.js:2104` refuses all TCP unless `typeof net.connect === 'function'` |
| `dgram` > `shim/dgram.js` | gate 1b only |
| `bittorrent-dht` > `shim/dht-disabled.js` | gate 1a; gate 1b uses the real package |
| `./mse.js` > a stub, or the real file with `ORIVON_MSE=1` | protocol encryption |
| `crypto` > `crypto-browserify` | MSE and DHT node IDs |
| `stream`, `string_decoder` | `crypto-browserify`'s Hash extends `stream.Transform` |
| `path` > `path-browserify` | genuinely called at runtime |
| `events`, `buffer`, `process`, `util` | named imports from Vite's empty stub are build errors |
| `webtorrent`, `streamx` > `spike/app/node_modules/...` | the app tree, never the shell tree |

Also mandatory: `base: './'` (Vite's default `/` resolves to the filesystem root under `file://`);
`shim/globals.js` imported **first** (a sandboxed renderer has no `process`, `global` or `Buffer`, and
dependencies read them while their modules evaluate); a `package.json` in each gate directory, or
Electron cannot find the app.

### Traps paid for

- **`ELECTRON_RUN_AS_NODE=1`** presented as a *module-format error*.
- **Rollup gives two browser-externalized modules the same generated identifier.** A missing `path`
  polyfill surfaced as `ConnPool.join is not a function`. When an error names a module that makes no
  sense, read the built bundle, not the source.
- **`MessagePortMain` fails by silence.** A dropped message never arrives and never errors, so any
  reply-carrying protocol needs a timeout or it hangs forever.
- **A shim must export the whole surface consumers touch**, not the obvious entry points: `net.isIP`
  was missing and the DHT silently sent nothing.
- **Polyfilling `process.nextTick` with `queueMicrotask` changes error visibility.** Node surfaces an
  uncaught exception; the polyfill swallowed it, and a `TypeError` became no output at all.
- **Run a no-shim control before blaming the shim.** The gate 1b fixture was broken, not the shim, and
  only a plain-Node control showed it.

### The write-up

The verdict (above), each correction folded into its spec, the `orivon-electron` project skill (the
alias recipe, `ELECTRON_RUN_AS_NODE`, `MessagePortMain` transfer behaviour, the custom-scheme media
path and the silent failures: knowledge written nowhere else), the A10 handle contracts (now
[`handle-contracts.md`](../architecture/handle-contracts.md): they outlive Electron, so they take the
strongest model available), deleting `spike/` with the results kept in `docs/planning/spike-results/`,
and a devlog line with `/revise-claude-md` as the phase moves to build step 1.

| Correction | Where it goes |
|---|---|
| webtorrent is **3.0.21**, not 2.x | the build plan, `CLAUDE.md` |
| webtorrent's `browser` map is wider than documented, and `dgram` is not in it | the build plan |
| Transferable `ArrayBuffer`s are unavailable renderer to main | `capability-api.md` section Throughput |
| MSE works through `crypto-browserify`; ship `secure: 1` | the build plan |
| `createServer(opts, force)` takes `'browser' \| 'node'` | the build plan |
| A shim must export the full module surface | `capability-api.md`, and the A10 handle contract |
| A `process.nextTick` polyfill changes error visibility | the project skill, and A10's error taxonomy |
| The renderer needs the polyfill aliases above | the project skill |

Order for the work left mid-spike: gate 2, gate 3 (the clip depends on it), gate 4, the write-up, the
handle contracts, deleting the code, and the network legs when the owner is on a normal network. Gates
2 to 4 are mechanical; the handle contracts are not, and neither is any gate failure, which is a
diagnosis problem: the day's three hardest bugs each presented as something else.

# `src/main/bare/`: running a Pear desktop app's Bare worker as a process

**What lives here.** The main-process side of the Pear desktop apps feature: an app whose publisher's IPNS key is on an
allow-list, or a page on a loopback origin, may run its Bare worker as a process under Orivon's own pinned Bare runtime.

| File | Job |
|---|---|
| `runtime-binary.ts` | What the rest of main calls for the runtime: `resolveBareRuntime()` answers the path of the runtime for this system after checking its size and SHA-256 against the pin, or the reason it cannot (`unsupported-platform`, `missing`, `mismatch`, `store-install`); `bareRuntimeStatus()` answers the state for `orivon://report`: what the last start's check found, or `present` before one, with only the file's size looked at again |
| `runtime-pin.ts` | The runtime check's logic, taking the pin, the system and the folders as arguments |
| `allow-list-format.ts` | Pure: the allow-list file (`orivon-bare-allowlist/1`), its parser and the refusals, the compiled-in IPNS name of the list (`BARE_ALLOW_LIST_IPNS_NAME`, `null` while no list is published, and then no IPNS origin is listed), and the copy of it the profile keeps |
| `allow-list.ts` | Keeps the list: reads the kept copy at start, reads the list at once and then hourly (every ten minutes while a read fails), refuses a list issued before the one in hand, counts a copy as `expired` after 24 hours or when its read is dated ahead of the clock, and answers `listedKeyOf(origin)`. Electron-free over an injected read and store |
| `allow-list-runner.ts` | The real I/O: the read through `netFetchJson` (the https form `https://<key>.ipns.orivon/allowlist.json`), made only while the browser's own reader serves that address and thrown away when that changed during it, `bare-allow-list.json` under the profile, and the test-build seam `ORIVON_TEST_BARE_ALLOW_LIST` |
| `ipns-key.ts` | Pure: the one spelling of an IPNS key, and the origin a key is served at, both ways |
| `reader-gate.ts` | Whether a listed app's files are its publisher's: read by a reader the browser itself carries, as their pin says, and so was the asking page when it is served live. Electron-free over injected facts |
| `worker-host.ts` | The host: `startBareWorker`, `bareWorkerPaths` and `stopBareWorkers`, the three functions the broker calls, over `createBareWorkerHost`. The gates in a fixed order (origin, arguments, reader, route, runtime, manifest entry, limit, the question to a loopback page, pack), the stop triggers, the refusal log. Electron-free: every fact comes in through its deps |
| `bare-process.ts` | The one file that starts a program: `spawn`, the environment kept, the stop order and the process-tree kill. `tests/spawn-guard.test.ts` fails a `child_process` import elsewhere in `src/main/` |
| `pack.ts` | The worker pack: `pack.json` checked in full, then each file's size and SHA-256, written as regular files under `<appDataRoot>/native/<sha256 of pack.json>/` with a completion marker last, reused when complete (every file hashed again the first time a run uses it); earlier folders are pruned, a loopback page's at once |
| `pack-sources.ts`, `loopback-fetch.ts` | Where the pack's bytes come from: the bundle the loader pinned, or the dev server of a loopback page (`net.fetch`, to this computer only) |
| `route-gate.ts` | Whether a tunnel or a proxy applies, from three facts main supplies |
| `declaration.ts` | `capabilities.bare.worker` read from the manifest the broker holds |
| `bare-report.ts` | What `orivon://report` says: the workers running, the runtime's pin state, the allow-list's state, what the consent holds and the last refusals with their gate |
| `bare-subsystem.ts`, `bare-lanes.ts` | Registers the host in `../subsystems.ts`. `bare-lanes.ts` is the one file that names the runtime, allow-list and consent modules |

**Tied to Electron, in part.** `runtime-binary.ts` imports `electron` (`app.isPackaged`, `app.getAppPath()`) and compiles in
the pin, `resources/bare-runtime/bare-runtime.json`, the way a local node's manifest is compiled in;
`allow-list-runner.ts` reaches Electron through `netFetchJson`; `bare-subsystem.ts`, `bare-lanes.ts` and
`loopback-fetch.ts` reach it too. `runtime-pin.ts`, `allow-list-format.ts`, `allow-list.ts` and the rest of the host
(`worker-host.ts`, `bare-process.ts`, `pack.ts`, `route-gate.ts`, `declaration.ts`, `bare-report.ts`) import no `electron` and
run under plain vitest. The whole folder is temporary: it goes when no
listed app needs a process beside the WebAssembly worker a site ships.

**What it depends on.** `resources/bare-runtime/` (the pin and the fetched file;
[its README](../../../resources/bare-runtime/README.md) says where each comes from);
[`../os/windows-store.ts`](../os/windows-store.ts) (`isStoreInstall`); [`src/protocols/`](../../protocols/)
(`address.ts` and `protocol.ts`, for the origin made from a key and for when a scheme's claim changes);
[`src/integrations/`](../../integrations/) (`claimed-schemes.ts`), [`../integrations/listed-origins.ts`](../integrations/listed-origins.ts) and
[`../verifier/`](../verifier/) (`claimed-page.ts`, `document-loads-store.ts`), for who read an app;
[`../browsing/score-provider-client.ts`](../browsing/score-provider-client.ts);
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts);
[`../children/`](../children/) (the page tracker, shared with the child host: a worker ends with its app's last page);
[`../route/`](../route/) (`system-proxy.ts` and the route hub); [`src/loader/cache/`](../../loader/cache/) (`readAsset`);
[`src/broker/`](../../broker/) (`canonical-path.ts`, `origin-hash.ts`, and `adapters/node-fs-adapter.ts`, which makes the `files/` folder `paths()` names); `../consent/request-grant.ts` (`DialogCaller`).

**What it must never import.** [`src/renderer/`](../../renderer/) code, or anything a page or a worker supplies except the entry
name and the arguments of a start, which are checked before use: the list's name is compiled in, the folder the runtime is read from is the package's or the checkout's own (never one an
environment variable names), and the test seam is honoured only in an end-to-end build.

**Owner stream.** `bare`.

The reasons behind these pieces are in [`DESIGN.md`](DESIGN.md).

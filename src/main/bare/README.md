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
run under plain vitest. The whole folder is temporary: it goes the day a
WebAssembly worker is the default.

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

## Design notes

**The runtime is verified at every start, from a folder only Orivon's installer writes.** The pin names the file by size
and SHA-256. A hash check and a start are two steps and an operating system's `exec` reads the file again, so a file
replaced between them would run: the in-process second check a local node's component gets is not available for a
native program. What closes the window is that the file is in the package, written once by the installer, and a link, a
file that is not regular or one that cannot be executed is refused beside a changed one. The report never hashes the file:
its form waits for the answer, and the file is near 50 MB.

**Refused rather than started where Orivon cannot start it.** A system with no pinned program answers
`unsupported-platform`. A Microsoft Store package answers `store-install`: an MSIX starts only the programs its
manifest names, and the manifest does not name this one.

**macOS.** The program is signed with the app's hardened runtime and its own entitlements
(`build/entitlements.bare.mac.plist`, signed by `scripts/build/mac-sign.mjs`): the JIT entitlements V8 needs, and library
validation off, because a worker loads native add-ons that its app's build made and Orivon never signed.

**A list that cannot be read keeps its last good copy for 24 hours, and never longer.** A key removed from the list
loses its no-prompt grant at the next read that drops it; an install that cannot read keeps it until the copy is a day
old, and a copy older than that lists nothing.

**A listed key says whose app it is, never whose files these are.** `ipns` is a scheme like any other: the package that comes
with the browser serves it, and an integration a person installs may serve it instead, with bytes no part of core checks. The
pre-grant starts a native program with no question, so it holds only for files whose pin names a row that a package the browser
carries declared and reads itself (`content.reader`, written at the install), whoever serves the address now: an app kept from
another reader's files stays refused after that reader is gone, and one the browser's own reader read goes on working with the
package off. A row another integration brought for the browser's reader to read a server through is refused as well, since the pin
does not say which reader read it. The facts fail closed: before the registry or the list of packages is there, no row is the
browser's own.

**A list is refused whole.** One entry that is not an IPNS key, or a key listed twice, says the publisher did not mean
the rest, and the copy in hand stays.

**A key is compared in the one spelling its origin's label has** (`canonicalKey`, a CIDv1 libp2p-key in base36), so a
base58 peer ID in the list and the same key in a tab's address are one key.

**The gates keep one order, and each refusal names its gate:** origin, arguments, reader, route, runtime, manifest entry, limit,
the question to a loopback page, pack. The question comes after everything that would refuse the start anyway, so a person
is never asked about a program that cannot start; `paths()` asks it in the same place. A place under the limit is taken
before the first wait, so starts made together cannot all pass, and freed by every refusal. After the waits (the question,
the pack's write) who read the files, the route, then the grant and the listing, are looked at once more before the process starts, and the
grant and the listing again once it is counted as running, since only then does a revocation or quit reach it.

**A worker is stopped the way its own end would stop it.** The IPC stream and stdin are ended first, so a worker that reads
them exits by itself; after `LIMITS.bareStopGraceMs` the process tree is killed. Not detached means no process group of its
own, so the tree is read from the process table (`ps`; `taskkill /T` on Windows) and killed deepest first, then read again for
what the first round let fork. A process that left its parent before the stop is not reached. Stopped by: the origin's last
page closing, the grant revoked, the key leaving the list, a route coming on, and quit.

**A route that comes on while a worker runs is found by an event or by a look every 10 seconds.** The route hub raises an
event for an app whose route changes; a proxy the system turns on raises none, and the whole browser's tunnel raises none
for a page on this computer. While any worker runs, the route is looked at again every `ROUTE_RECHECK_MS`; with none
running there is no timer. A worker may therefore run for up to that long after a route came on.

**The environment is `minimalEnvironment`.** Kept: `PATH`, the home folder and user name, `LANG`, `LANGUAGE`, every `LC_*`,
`TZ` and the temporary folder; on Windows also `SystemRoot` and `windir` (the network libraries do not load without them),
the shell and its extensions, the user and application folders. Never kept: `ELECTRON_*`, `NODE_*`, `ORIVON_*`, any
proxy variable, and everything else.

**What happens at quit, and when main crashes.** The quit waits at most two seconds for what its subsystems finish (`QUIT_FLUSH_TIMEOUT_MS` in `../index.ts`), less than the grace time, so a worker that has not exited by then is ended by the exit listener below. An exit that runs JavaScript (`process.exit`, the handler that ends the process on an
unhandled rejection) ends every live worker tree from a synchronous `exit` listener. A crash that runs none (a native fault,
`SIGKILL`, power loss) leaves the workers reparented; the pipe to main closes with it, so a worker that reads `Bare.IPC` sees
the end and exits, and one that does not runs on. Two things could close that gap and neither is built: on Linux the
child sets `PR_SET_PDEATHSIG` (it needs code in the child, which a plain `spawn` cannot run), and on Windows a job object
with `KILL_ON_JOB_CLOSE` (it needs a native binding or a helper program; Rule 8 keeps native modules out of Orivon's
dependencies). macOS has neither.

**The pack is written, never linked.** Every path is checked before anything is written: no absolute path, `.` or `..`,
backslash, NUL, `%`, `?`, `#`, nor a name the bundle's own canonical-path rules refuse, and no two paths that one
filesystem would make one. The folder is made in a new staging folder, each directory by itself and each file with
`O_EXCL`, so nothing already there is followed; the marker is written last and the staging folder is renamed into place.
A folder that is complete (the marker, and every file a regular file of the right size) is reused without reading the
files again. Earlier packs of a listed app are removed once a day old and not in use; a loopback page's are removed as soon as a new one
is written, since a dev server writes one at every build. A folder a running worker reads, or one a start is preparing,
is never removed. The bundle holds at most
`MAX_BUNDLE_ENTRIES` (4096) files, so a pack of an installed app is smaller than `LIMITS.barePackMaxFiles`; only a loopback
page's pack can reach that many.

**A loopback page's pack is whatever its dev server serves at that moment.** Orivon never pins it. Only the person's yes
under the highest warning stands between that server and a native process, which is why the prompt comes first.

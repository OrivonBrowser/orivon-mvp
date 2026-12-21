# `src/main/bare/`: running a Pear desktop app's Bare worker as a process

**What lives here.** The main-process side of the Pear desktop apps feature: an app whose publisher's IPNS key is on an
allow-list, or a page on a loopback origin, may run its Bare worker as a process under Orivon's own pinned Bare runtime.

| File | Job |
|---|---|
| `worker-host.ts` | The host: `startBareWorker`, `bareWorkerPaths` and `stopBareWorkers`, the three functions the broker calls, over `createBareWorkerHost`. Five gates in a fixed order (consent, route, runtime, manifest entry, pack), the stop triggers, the refusal log. Electron-free: every fact comes in through its deps |
| `bare-process.ts` | The one file that starts a program: `spawn`, the environment kept, the stop order and the process-tree kill. `tests/spawn-guard.test.ts` fails a `child_process` import elsewhere in `src/main/` |
| `pack.ts` | The worker pack: `pack.json` checked in full, then each file's size and SHA-256, written as regular files under `<appDataRoot>/native/<sha256 of pack.json>/` with a completion marker last, reused when complete |
| `pack-sources.ts`, `loopback-fetch.ts` | Where the pack's bytes come from: the bundle the loader pinned, or the dev server of a loopback page (`net.fetch`, to this computer only) |
| `route-gate.ts` | Whether a tunnel or a proxy applies, from three facts main supplies |
| `declaration.ts` | `capabilities.bare.worker` read from the manifest the broker holds |
| `bare-report.ts` | What `orivon://report` says: the workers running, the runtime's pin state, the allow-list's state and the last refusals with their gate |
| `bare-subsystem.ts`, `bare-lanes.ts` | Registers the host in `../subsystems.ts`. `bare-lanes.ts` is the one file that names the runtime, allow-list and consent modules |

**Tied to Electron, in part.** `bare-subsystem.ts`, `bare-lanes.ts` and `loopback-fetch.ts` reach Electron; the rest imports
none and runs under plain vitest. The whole folder is temporary: it goes the day a WebAssembly worker is the default.

**What it depends on.** [`../children/`](../children/) (the page tracker, shared with the child host:
a worker ends with its app's last page), [`../route/`](../route/) (`system-proxy.ts` and the route hub),
[`src/loader/cache/`](../../loader/cache/) (`readAsset`), [`src/broker/`](../../broker/) (`canonical-path.ts`, `origin-hash.ts`), `../consent/request-grant.ts` (`DialogCaller`).

**What it must never import.** [`src/renderer/`](../../renderer/) code. No value a page supplies reaches a path, a program
or an environment here except the entry name and the arguments, and both are checked before use.

## Design notes

**Gate order is consent, route, runtime, manifest entry, pack, and each refusal names its gate.** A page on this computer is
asked before anything else is looked at, so the person is asked about a program that may then not start. After the waits
(the question, the pack's write) the grant, the listing and the route are looked at once more before the process starts.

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

**What happens when main crashes.** An exit that runs JavaScript (`process.exit`, the handler that ends the process on an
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
files again. Earlier packs of the app are removed once a day old and not in use. The bundle holds at most
`MAX_BUNDLE_ENTRIES` (4096) files, so a pack of an installed app is smaller than `LIMITS.barePackMaxFiles`; only a loopback
page's pack can reach that many.

**A loopback page's pack is whatever its dev server serves at that moment.** Orivon never pins it. Only the person's yes
under the highest warning stands between that server and a native process, which is why the prompt comes first.

# `src/main/bare/`: why it is built this way

The map is [`README.md`](README.md).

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
A worker belongs to its origin, not to one page, so the question asked is the origin's route (`routeFor`) and whether any
tab shows the website on a tunnel (`tabKindShowing`); a tab that takes one there is an event too (`onTabRoutesMoved`). A
page that itself runs in a tunnel's session starts none, whatever its tab shows by then (`bare.run`).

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

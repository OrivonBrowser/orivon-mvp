# `src/broker/adapters/`: why the code has its shape

This holds why the code here has the shape it has, and is read only when changing a decision made here. [`README.md`](README.md) is the map.

**A TLS listener hands each raw connection to one `tls.Server` that never listens (`tls-listen-adapter.ts`).** `emit('connection')` makes Node run its own server logic, client-certificate verification included, which a hand-built `TLSSocket` would skip. `tls.Server` ignores a `secureContext` option, so the credentials are parsed once, at listen time, into that one server. Node's handshake timeout restarts on every byte, so each attempt also has an absolute timer. `resetAndDestroy()` throws on a TLS socket, whose handle is the TLS layer: the RST goes through the raw socket, and the TLS socket is destroyed after it has closed, since destroying both in one turn crashed the process natively. `attemptOf` finds a TLS socket's raw one by `_parent`, a private field, because `tlsClientError` after a hang-up leaves no address to match on; if Node renames it, an unattributed failure is still counted and the attempt's own timer frees its slot.

**A TLS listener offers no resumption, and `handshakeOf` does not trust `authorized` on a reused session (`tls-listen-adapter.ts`).** Node reports a resumed TLS 1.3 session as verified (`X509_V_OK`) though no certificate was checked, so a client that sent none, or one that failed verification, reconnecting with its ticket would read as `authorized`. Tickets are turned off (`SSL_OP_NO_TICKET`), and the server is given no `newSession` or `resumeSession` listener, so the runtime has no session store to resume from: a client may still be handed a session and present it, and gets a full handshake. `handshakeOf` then forces `authorized` false, with an `authorizationError`, for a reused session or a connection with no peer certificate, so the property does not rest on the runtime's setting alone.

**The `tls.Server` keeps nothing of its credentials, and the bundle is copied (`createServerFor`).** `tls.Server` stores `key`, `cert`, `pfx`, `passphrase` and `ca` as properties of its own beside the context it builds, which handshakes use alone, so they are cleared once it is built. `Buffer.from(pfx.buffer, offset, length)` is a view that pins the whole buffer under it (a 2.4 KB bundle sliced from a 64 MiB buffer held all 64 MiB), so the bundle is handed over as a copy.

**One remote address may hold eight pending connections (`MAX_PENDING_PER_ADDRESS`).** A client that connects and says nothing holds a place until the handshake deadline, and the listener's 511 places would be one machine's to fill. Past eight waiting or handshaking from one address, its arrivals are reset and counted as failed handshakes with their own code. Established connections do not count, so a busy client of the app is not capped by its own good traffic. The loop over the pending connections is at most 511 long and compares keys read once at each arrival, which is simpler than a count to be kept right on every exit path. A loopback client is not counted: every program on this computer shares that address, so a cap on it would be a `local` listener's whole bound for unfinished connections and reset a local program that opens nine at once, while the 511 places and the 16 handshakes still bound them. Many addresses together still fill the places, which `security-model.md` T11d names.

**The computer's own roots count for a peer on the internet alone (`computer-roots.ts`).** A program that inspects HTTPS answers with a certificate only the computer's store vouches for, and a page's `fetch` believes it. A name match is authorised by the certificate, so a company's inner server, whose certificate the same store vouches for, would open to any wide grant if the store counted everywhere. The capability file knows the addresses before the dial and marks the target (`SecureDialTarget.computerRoots`); this folder only obeys the mark. One context serves every dial with no credentials of its own, since building one reads several hundred roots.

**Credentials that need a key derivation are opened on a worker first (`credential-probe.ts`).** `node:tls` opens a PKCS#12 bundle or a passphrase-protected key synchronously, and the time follows the iteration count inside the file. The worker runs `createSecureContext` with the same options under a deadline that starts when the worker reports it is ready, after its start and its loading of `node:tls` (a slow start is not the credentials' cost); a bundle or key that takes longer is refused naming `pfx` or `key`. A worker cannot be stopped inside the runtime's native call, which was measured (a 3 s derivation ran to its end after a terminate at 0.3 s, and the process, Electron's included, exits only when it has), so a refused bundle's thread keeps its core until the derivation ends and counts against `MAX_CONCURRENT_PROBES` until it exits; a stream of costly bundles would otherwise start threads without bound. A bundle that loads in time is opened again on the main thread, which costs about what it cost the worker, so that cost is taken from a budget (`MAIN_THREAD_BUDGET_MS`, refilled at a tenth of every second) and a call that finds it spent is refused `'limit'`; bundles that each fit the deadline cannot keep the thread busy. The worker, the cap and the budget are shared by every app, so one app's stream of costly bundles makes another's encrypted credentials wait. A dial opens its bundle once on the main thread and hands that context to every address it tries, as a re-derivation per address would multiply the cost. When the deadline's timer runs before the main thread has read an answer that already arrived (a busy main thread), the answer is read first. The worker's source is a string run with `eval: true`, so no separate file has to be bundled. Both `listenSecure` and `connectSecure`, direct or routed, use it, once per call. A process that could be killed would remove the unstoppable thread and the exit wait; starting one is the shell's to do (this layer imports no `electron`), and nothing starts one for this yet.

**A held port is dialled at a port kept closed, not answered at once (`closed-port.ts`).** A refusal made with no dial takes none of the time a refused dial takes (tens of microseconds, an event-loop turn and, on Windows, about a second per address), and a page that times `orivon.net.connect` reads which ports are held from that. The port is drawn at random from the quiet band (`QUIET_PORTS`, the band the browser's own pickers draw from, below every system's default range for the local end of a connection and for `listen(0)`), each candidate listened on briefly on `127.0.0.1` and on `::1` (IPv6 only, loopback only, so no firewall prompt) and closed at once; the system's own choice is the last resort when the band's draws are all taken or held. It is kept closed by policy: `ownLoopbackPort` holds it for every caller, for a bind (its `forBind`) as for a dial: `listen`, `listenSecure` and `udpBind` on it answer as on a taken port, in the bind loop (`TakenPort`, `../policy/bind.ts`; the bind check's `snapshot` (`forBind`) reads the closed port as the live check does), so no listener the broker opens lands on it, the browser's own pickers skip it (`keepClear`), and a pick avoids every port a browser listener or an installed declaration holds. Node binds a TCP port only to listen on it, so a bound-but-silent socket is not available. The port is published before the probes close, so no listener the broker opens can take it in between. It never moves for use: a page that probes the ports it may listen on would see a new held port appear after each held dial. It moves only when a dial to it connects or gives up waiting (something took it, which only a program on this computer can cause) or when a declaration comes to cover it. A connection whose both ends are that port is the port connected to itself (a holder of `tcp.router` dialled from it), which nothing took, so it never moves the port: no caller can burn it by naming it. Only the addresses that reach this computer are dialled at the port, so a name that also resolves a remote address sends nothing there and tells its owner nothing of the port. Until the first pick is in, and just after a move, a held port is refused at once as it was before. A dial to it that ends before a peer answers is forwarded as any dial's refusal is, so the system supplies the code, its words, the platform code, the race of the two addresses of `localhost` and the in-flight slot. A datagram to a held port sends an empty datagram from the same socket to that port on the first address that reaches this computer and returns the system's answer, so an address family or a system that refuses a send to a closed port refuses it here, and the page's payload goes nowhere. A secure dial of a held port starts its handshake at the port kept closed, so whatever took the port (only a program on this computer can have) is sent the ClientHello (the name asked, the application protocols) and, under a certificate request, the credentials the call supplies, before the dial is found to have connected; withholding them would cost the answer that unloadable credentials give on a held and a closed port alike.

## A group of new files made durable together (`groupNewFiles`)

A synchronous fsync of a file and of its folder holds the main thread, which is also Chromium's UI thread, and a start that writes the same
new files many times pays it each time. A group drops both fsyncs for the files its caller names that did not exist, and makes each durable
once when it closes, off the main thread.

What is given up: only when the computer itself stops (power, kernel) before the group closes, and only for those files. A crash of the
process loses nothing, since the rename is made and the operating system holds the bytes. After a power cut such a file may be absent or
empty, in any combination with the others, whatever order they were written in.

The caller names the files, and the default for every other path is durable in the call. Anything else would put into the group whatever the
person or another part of the browser happens to write for the first time while it is open, a key or a password store among them. A file
belongs in a group only if, absent or empty beside everything else, it blocks nothing and the next start makes it again or does not need it.

A file that already existed keeps both fsyncs: what a profile holds never loses a guarantee.

## A write the disk confirms later (`write-behind.ts`)

An fsync on the main thread stops every window, menu and page for as long as the disk takes: a few milliseconds on an idle fast disk, 0.2 to 2.3 seconds
each on a laptop whose disk was busy, 27 times in the first minute of a new profile. `writeFileBehind` puts the new file in place at once and has the disk
confirm it off the main thread, one file at a time, since the threads that do it also read files for every page.

What stays: a reader sees the new file when the call returns, a crash of the browser loses nothing, and after a power cut a file is one whole version, never empty or cut.
The last version the disk confirmed stays beside the file as a hard link until the new one is confirmed, and `startWriteBehind`, before anything reads the profile,
puts it back over a file whose digest is not the new version's. Renaming without that link would leave this to the file system: ext4 flushes a file renamed
over another but not a new one, and others promise neither.

What is given up: after a power cut, a write made in the moment before may be undone. The disk is asked as soon as it is free, so that moment is as long as the
main thread used to wait. So it is for state the person can see and set again (which integrations are added, what a site may do). A payment, a key, a password and anything that must be on
disk before something leaves this computer keep `writeFileAtomic`, which is durable when it returns.

Windows keeps `writeFileAtomic` for all of them: a file whose version before is still open there may refuse to be replaced, which is not measured yet.

## Watching a folder

**Linux keeps one watch for each folder (`folder-watcher.ts`).** Node's own recursive `fs.watch` there opens a watch for
every folder with no bound, and every program of the person shares one supply of inotify watches, so a large tree would
take the person's editor's. Each watch is counted against `LIMITS.watchedFolders` and against a quarter of
`/proc/sys/fs/inotify/max_user_watches` for all apps together. macOS and Windows watch a tree with one call.

**A folder is watched through an open descriptor** (`/proc/self/fd/N/.`), opened without following a link and checked
to be where the path says, so what is watched cannot be swapped for a link between the check and the watch. The `/.`
also makes the system name the folder's own changes `.`, which no child can be; watched by path, they carry the
folder's own name and look like a child of it.

**Windows says a removal without end.** While a watched folder is being removed, Windows names it by its full `\\?\` path,
over and over, and it still answers `lstat` until the watch lets go of it (measured). A name inside the folder is always
relative, so a full path ends the watch.

**What is not heard.** A folder above the watched one that is renamed or moved says nothing: the watch stays with the
folder itself.

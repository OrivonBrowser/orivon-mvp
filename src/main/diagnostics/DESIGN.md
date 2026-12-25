# `src/main/diagnostics/`: why the code has its shape

This holds why the code here has the shape it has, and is read only when changing a decision made here. [`README.md`](README.md) is the map.

**A run the window system ended is `display-lost`, not an abnormal exit.** On Linux under Wayland the desktop can drop a client that stalled, and Chromium cannot go on without its display connection: the shell window is destroyed with no `close` event (only `closed`) and the process ends without `before-quit` or `will-quit`, so the run marker stays behind and the next start would call it "ended without an orderly quit", which a person reads as Orivon crashing. The shell calls `noteWindowSystemEnd` from the window's `closed` handler when `close` never ran; it writes `endedBy: 'window-system'` and the stall counts at that moment into the run marker before it returns, since nothing runs after it, and logs one line. The next start's `uncleanExitRecord` then gives the record the reason `display-lost` and words that say the desktop's display server ended its connection. The kind stays `unclean-exit`: the report server accepts only the four kinds of `CrashKind`, and `reason` is free text. Three runs are left alone: one that recorded a fatal error (`app.exit()` destroys windows without a close too, and that run has its own record), one that quit in order (the marker is gone and a closing window must not bring it back), and one a native dump explains (the dump says what happened; the marker field is only the cause when nothing crashed). The stalls go in the marker, not only in the report's `browser.mainStalls`, because a report is built by the next run, whose counts are its own.

**The main process's stalls are read from a timer's lateness, not from `monitorEventLoopDelay`.** `main-stalls.ts` runs a 500 ms timer and reads how late each run is. A `monitorEventLoopDelay` histogram holds percentiles over a window: it cannot say how many stalls passed 1 s or 5 s, nor when each one was, and both are what the report's counts and the one log line per stall of 2 s or more need. The price is that a stall reads up to one interval short. The clock is `performance.now()`, which does not move with the wall clock; a delay of ten minutes or more is the computer asleep and is not counted. A stall line is limited to six a minute so a main process that keeps stalling cannot push the log's 1000 lines out; the counts still hold every stall. The six is *provisional*; a real log would settle it.

**The Nym tunnel's host writes only its own lines to the log.** The WebAssembly library the host runs passes its own strings to
`console.error` and `console.warn`, and they can name where a Nym-routed app connects, which is what Nym exists to hide. Every line
the host's own code writes begins with `[nym-tunnel]`, its unhandled-rejection handler included; `HostLog`'s `onlyTagged` counts
the others and leaves them out, and one line a minute says how many came "from the Nym library". What Node prints itself when the
host crashes carries no tag and is left out as well: the supervisor reports the exit and its code. This is a `HostLog` option, not
Nym code here, so another host that runs a library can ask for it.

**A host's lines are collapsed and capped for the log's sake.** A line a host prints again and again, such as the light client's
refresh failure at every retry, is written once; the identical lines after it (same stream, same text, a stack counting as one) are
counted, and one line says "the line above repeated N times" when a different line comes, when the minute ends or when the app
quits, so a failure that never changes costs two lines a minute instead of twelve. Repeats do not count against the allowance; the
line that counts them does, and is never refused. A host keeps at most 60 lines a minute written as they come, shared by its two
streams and by every process it is forked as. At the first line past that, one marker line says so at once ("more than 60 lines this
minute"); the rest are counted, the last 5 entries of them are kept, and when the minute ends they are written with the count, so
the lines nearest a failure are in the log even when a flood came before them. It bounds the 1000-line ring against a host that
loops, so a few minutes of main's own lines are not pushed out by one host. An entry (a stack) is never cut. `hostForker` has
`HostLog.flush()` run on `will-quit`, from a listener placed ahead of this folder's own, which writes the log file out and ends the
run: what a host held back is then in the file, not lost with the process. A host whose switch (`ORIVON_VERIFIER_LOG`,
`ORIVON_IPFS_NODE_LOG`, `ORIVON_SWARM_NODE_LOG`, `ORIVON_NYM_TUNNEL_LOG`, each `=1`) is on is neither collapsed, capped nor
filtered: a developer running from a terminal sees everything the host prints. The 60 is *provisional*. A host writes mainly one
line per site mounted, one per file of 256 KiB or more and one per failure, so only a failure flood reaches 60 a minute.
A source run of the Swarm end-to-end spec (six sites mounted, one large file read, 13 s) made the verifier host write 6 lines, 4 within
one second; the smoke run, which loads no `.eth` name, made it write none, and the other hosts ran in neither. A real person's log
would settle the number.

**An address in a log line is cut to its scheme and the kind of its site, in the report only.** Electron, Node and Orivon's own code print
addresses through the console: a failed or refused load is `electron: Failed to load URL: <the page's whole address> with error: ERR_...`, which
Node writes with `console.error`, and the loader, the first visit and the verifier name the origin of a site or an app. They reach the ring, and
the log box is ticked when the form opens while the page address is not, so a line is not allowed to say which page the person was on.
[`address-redact.ts`](address-redact.ts) turns every `scheme://` address in a log line into the scheme, a `••••` for the site's name with the last
label of a domain name kept (`https://••••.org/••••`, `http://••••.onion/••••`, `ipfs://••••`, `file:///••••`) and `/••••` when anything follows the site:
its credentials, port, path, query and fragment are gone, since each can name the page or hold a token. What stays is what a developer reads a
line for: the error name, the scheme (which network failed), whether the site was a name on the web, an `.eth` or `.onion` name, or no domain
at all (a content identifier, an address), and a loopback address whole with its port (which local service failed). The names of Orivon's own pages (`orivon://settings`)
stay. `report-payload.ts` applies it to the log's lines beside the home directory, and one pass over a line already cut changes nothing.
`logs/current.log` on this computer keeps the whole address, except of a page that failed to load: `DiagnosticsService.log` cuts that one to its
site (and names none in a private session) before the ring and the file, in Electron's line, a rejected load's message and its `url`. The page address the person ticks, the description they wrote and the crash's message and
stack are not cut: the first two are the person's own words, and a stack names Orivon's own files by address. A host name or a path that is not
written as `scheme://` (a bare `vitalik.eth`, `/ipfs/<cid>/x`) is not found, and a private window's pages are cut the same way when the person
ticks a log that starts unticked.

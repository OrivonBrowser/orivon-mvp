# `src/main/diagnostics/`: why the code has its shape

This holds why the code here has the shape it has, and is read only when changing a decision made here. [`README.md`](README.md) is the map.

**WebGPU is ruled out here, never ruled in.** Main cannot ask for an adapter, so [`webgpu-state.ts`](webgpu-state.ts) answers `available` only when a page reports that it got one (the About page does). With no page, a computer where Chromium shows no block reads `unknown`, in a report too. A reason is given only when the inputs show it: a missing device list is not "no graphics card", an unnamed Ozone platform is not an X11 session, and on Windows only Chromium's own status for WebGPU says pages are drawn on the processor, since compositing can fall back to it while WebGPU still works (a computer with only Microsoft's software renderer, WARP, reports `unavailable_software` and gives a page no adapter). When more than one reason holds, the one that holds on any session comes first (pages drawn in software), then the session or maker, then Chromium's own "off". The entry sits in the report's `gpu` group beside the features, and survives the shrink step that drops the features: it is the short form of them. On X11 the run's own reading of the WebGPU-on-X11 setting decides what is said: with the switches on, X11 is not blamed for every card and only a page that got no adapter says Vulkan found none (`x11-vulkan-no-adapter`); a revert Orivon recorded is the reason, before the processor check, because a bad run is what leaves pages drawn there (`x11-vulkan-reverted`). The report carries the setting's value at the start and the revert's time and word under `gpu.x11Vulkan`.

**A report keeps the host a folder is served at, and the id of its integration, and cuts every other address.** [`address-redact.ts`](address-redact.ts) keeps `https://<folder name>-<eight digits>.unpacked.invalid` whole, and the `#<id>` that follows it in an integration's principal (`integration:<origin>#<id>`), because the host names a folder on this computer and no site anyone visited, the Unpacked card shows the same host, and the id is the one the developer wrote in the folder's manifest: a line of the log is matched to its card and says which of the folder's integrations it is about. The `.invalid` top-level domain never resolves, so no page the person visited can be at such a host, and the label must have the folder slug's exact shape (`isUnpackedHost`). What follows the host is cut as for any address, but for that id; the trade is that the folder's last name and its path hash appear in a report, only while the Developer switch is on and a folder is loaded, in a log the person reads in the preview and can leave out.

**A page's lines have a budget a minute.** A page may write 20 lines a minute, so one that fails in a loop cannot push the rest of the 1000-line ring out; the others are counted and one line says "N more messages in the last minute were left out". The 20 is *provisional*: a page's real failure rate is unmeasured, and a report in which a page's first 20 lines hid the cause would settle it.

**A run the window system ended is `display-lost`, not an abnormal exit.** On Linux under Wayland the desktop can drop a client that stalled, and Chromium cannot go on without its display connection: the shell window is destroyed with no `close` event (only `closed`) and the process ends without `before-quit` or `will-quit`, so the run marker stays behind and the next start would call it "ended without an orderly quit", which a person reads as Orivon crashing. The shell calls `noteWindowSystemEnd` from the window's `closed` handler when `close` never ran; it writes `endedBy: 'window-system'` and the stall counts at that moment into the run marker before it returns, since nothing runs after it, and logs one line. The next start's `uncleanExitRecord` then gives the record the reason `display-lost` and words that say the desktop's display server ended its connection. The kind stays `unclean-exit`: the report server accepts only the four kinds of `CrashKind`, and `reason` is free text. Three runs are left alone: one that recorded a fatal error (`app.exit()` destroys windows without a close too, and that run has its own record), one that quit in order (the marker is gone and a closing window must not bring it back), and one a native dump explains (the dump says what happened; the marker field is only the cause when nothing crashed). The stalls go in the marker, not only in the report's `browser.mainStalls`, because a report is built by the next run, whose counts are its own.

**An integration host's end is written beside the run marker.** A host's minidump may hold the memory of an Account's phrase, so none is ever offered. A dump written a few seconds after the host's end is deleted at the next ask or start, but a run that ends before that sweep would leave the next start a dump no record owns, which the unclean-exit record takes for the run's own and a report could carry. `noteHostEnd` therefore writes the newest ends into `running.json` before it returns, and `begin` deletes the dumps written about them before it looks for the run's own. A host that dies in the instant before it is noted has no end to go by: that remains unclassed.

**The main process's stalls are read from a timer's lateness, not from `monitorEventLoopDelay`.** `main-stalls.ts` runs a 500 ms timer and reads how late each run is. A `monitorEventLoopDelay` histogram holds percentiles over a window: it cannot say how many stalls passed 1 s or 5 s, nor when each one was, and both are what the report's counts and the one log line per stall of 2 s or more need. The price is that a stall reads up to one interval short. The clock is `performance.now()`, which does not move with the wall clock; a delay of ten minutes or more is the computer asleep and is not counted. A stall line is limited to six a minute so a main process that keeps stalling cannot push the log's 1000 lines out; the counts still hold every stall. The six is *provisional*; a real log would settle it.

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
`ORIVON_DECODER_HOST_LOG`, each `=1`) is on is neither collapsed, capped nor
filtered: a developer running from a terminal sees everything the host prints. The 60 is *provisional*. A host writes mainly one
line per site mounted, one per file of 256 KiB or more and one per failure, so only a failure flood reaches 60 a minute.
A source run of the Swarm end-to-end spec (six sites mounted, one large file read, 13 s) made the verifier host write 6 lines, 4 within
one second; the smoke run, which loads no `.eth` name, made it write none, and the other hosts ran in neither. A real person's log
would settle the number.
The decoder host's and the account signer's own code print nothing, so each asks for 4 a minute (`QUIET_HOST_LINES_PER_MINUTE`): the
four hosts that talk at 60 and these two together stay under a quarter of the ring, which `host-fork.test.ts` checks against the forks
it finds. A crash still reaches the log: past the allowance the minute's last entries are written when it ends.

## Readings state counts the report promises

`confirm-each-call-hook.ts` states how the questions of a "confirm each call" group ended, by the standard's code and group and by four fixed words (`allowed`, `remembered`, `by-mode`, `declined`), as `browser.confirmCalls`: a count is one question put to the person, one call a yes kept let through, one call the person's mode answered, or one call that ended declined. A call that waited on a question already asked for the same site and address is not counted again, so the counts are of questions and kept yeses, not of every call. An installed standard's code carries its definer and its group is any word its author chose, so the code and the group are stated only as a pair and only for a standard the build defines (a code with no definer, which only Orivon's own registry may define): the pair of an installed standard is counted under `other` and `other`, so none of its text reaches a report and it takes no slot an official pair could use. A run keeps at most sixty-four pairs of the build's own besides that row (a bound the standards of the build do not reach), and a report states at most sixteen rows, the pairs asked about most, with the rest summed into the row of `other` and none dropped. `forget-owed-hook.ts` states what the browser still owes the integration hosts when it retires what it kept for a site, as two whole counts (`integrationHosts.owes`): the hosts that have not heard a retirement, a clear or an id a Delete ended (a host owed only an id counts as a host, and the ids themselves are not counted), and the retired spaces owed one by one. `pin-reading.ts` counts the pins of the installed apps, the ones the Apps page lists (a folder holding a pin, whatever grants it holds), by what their content address says, as three whole counts (`browser.installedPins`): followed to the latest version their source found, fixed to the content's own hash, and unread. A report reads at most 256 pins in full, each in its own turn after an asynchronous listing, so a profile with a great many installed apps costs a bounded amount; the apps past that bound are counted in `unread` and their pins are not read, so a nonzero `unread` says the other two counts are of the first apps listed. The bound is provisional: no profile holds nearly that many installed apps, and a measured read of a large profile would settle it. A pin that names no content of its own is neither followed nor fixed, and no origin, address or content id is read into the count. `pin-format-hook.ts` states where the one-time rewrite of the stored pins to the current form stands, as `browser.pinFormat`: a state (`idle`, `running`, `done`, `failed`), the whole number of tries, one closed word for why a try did not finish, three whole counts of files (rewritten, left as they are because the build reads them in no schema, and read in the earlier form, in this run) and, for a try that stopped on files that fit no form, one count for each of four closed kinds of file (an app's pin, a consent waiting, a pin of the integrations' bundle store, a pin of an earlier tree it keeps). All four are counts only: a site, an address, a folder, a stamp, a host or an app has no place in them, and each hook restates the reading field by field, so a reader that knows more cannot put it in a report.

`scheme-apps-hook.ts` states for how many address schemes served by an installed integration the computer opens links with Orivon (`browser.systemSchemeApps`):
one count, read from the system when the report is made (`../os/scheme-app.ts`'s `countSchemeApps`, set by `../os/scheme-app-runner.ts`), never which scheme or
program. A run that may not register (from source, an AppImage, a private session) and a system that cannot say count none.

**A handler that refuses a request it could not judge writes few lines, and none that carry its error's message.** `cancel-log.ts` gives each such handler a writer (`createCancelLog`) over the same `MinuteCap` that bounds a page's lines: the first three failures of a minute are written, the rest are counted, and the count is one line when the minute ends. A gate that fails does so on every request until its source answers, and the report reads only the newest 1000 lines of the log, so an unbounded line would push out the one that said why the source failed. The line names the failure by the error's name when it has the shape of an engine's (`TypeError`), and by a fixed word otherwise; the message of an error a gate hits can be the address or the path of the request, which the lines about a refusal keep out of the log as the name hold guard's own line does.

**One line says where a page load's time went.** When a load a page claimed ends, the verifier host writes it
(`../../protocols/verifier-host/serve/load-line.ts`): `[verifier] load loaded in 8420 ms: name installed 12-6130; content Orivon's IPFS node
6131-8390; page Orivon's IPFS node 8391-8420`. Times are milliseconds from the load's start, a step's state follows it unless it is `done`, and `?`
is an end it never had. Who did a step is a word this build wrote (a record type, a built-in row, a tunnel's fixed words) or the name of
a row of a package the build carries, and `installed` for every other doer, a name resolver included. It holds no name, address, content id or server's
words. A remembered page served again, well and in under 2 seconds, writes nothing.

**A report counts the daily budgets the person set, not whose.** `browser.budgetChanges` holds, for each kind of holder (site,
integration, extension), how many budgets were set this run: read from the broker at the moment the page asks, a kind nobody set one
for says nothing, and neither a holder nor a number is in it.

**An address in a log line is cut to its scheme and the kind of its site, in the report only.** Electron, Node and Orivon's own code print
addresses through the console: a failed or refused load is `electron: Failed to load URL: <the page's whole address> with error: ERR_...`, which
Node writes with `console.error`, and the loader, the first visit and the verifier name the origin of a site or an app; a failed `use` call (`[use] <kind> use.call <code>.<fn> failed: <error>: <message>`) has no origin or argument. They reach the ring, and
the log box is ticked when the form opens while the page address is not, so a line is not allowed to say which page the person was on.
[`address-redact.ts`](address-redact.ts) turns every `scheme://` address in a log line into the scheme, a `••••` for the site's name with the last
label of a domain name kept (`https://••••.org/••••`, `http://••••.tunnelled/••••`, `ipfs://••••`, `file:///••••`) and `/••••` when anything follows the site:
its credentials, port, path, query and fragment are gone, since each can name the page or hold a token. What stays is what a developer reads a
line for: the error name, the scheme (which network failed), whether the site was a name on the web, an `.eth` name or a name under a domain found for a proxy (that domain is kept whatever its length, since the report's own lines name it), or no domain
at all (a content identifier, an address), and a loopback address whole with its port (which local service failed). The names of Orivon's own pages (`orivon://settings`)
stay. `report-payload.ts` applies it to the log's lines beside the home directory, and one pass over a line already cut changes nothing.
`logs/current.log` on this computer keeps the whole address, except of a page that failed to load: `DiagnosticsService.log` cuts that one to its
site (and names none in a private session) before the ring and the file, in Electron's line, a rejected load's message and its `url`. The page address the person ticks, the description they wrote and the crash's message and
stack are not cut: the first two are the person's own words, and a stack names Orivon's own files by address. A host name or a path that is not
written as `scheme://` (a bare `vitalik.eth`, `/ipfs/<cid>/x`) is not found, and a private window's pages are cut the same way when the person
ticks a log that starts unticked.

**What a utility process prints is main's log.** A host forked with Electron's default output would print past main, to the app's own
stderr, which a packaged Windows app has nowhere to show, and no report could hold it. `hostForker` forks the
verifier host and the decoder host with `stdio: 'pipe'` and `HostLog` writes each line to main's
console as it arrives, through the same `scrub`, ring, file and redaction as any line of main's;
a terminal shows it once. A host's stdout is written at `log` and its stderr at `warn`, so a `console.error` of a host
reads as a `WARN` line; a line that does not begin with the host's own tag (`[verifier]`,
`[decoder-host]`) gets it put in front, and an indented line stays under the line before it. A line is not cut before the scrub: a
key main has noted can straddle the length the ring keeps, so the scrub sees the whole line and `logLines` cuts after it (only a
line that never ends is written in pieces, at four times that length, so memory does not grow). A last line with no newline is
written when its stream ends, not when the process exits: Electron ends the streams itself and output can still be in the pipe at
`exit`, so a crash line split across reads stays one line; a stream still open 2 s after the exit is read as ended. The pipe is
always read to its end: a host whose pipe nobody empties stops. A host's lines tell no more than main's: the light client's are
cleaned in the host of the servers the person typed, the scrub covers any key main has noted, the home folder becomes `~` in a
report, and the rest are counts, durations, sizes, the host names of Orivon's own gateways, or the text of an unexpected failure,
which can name a site or a file, as the report says of any line (main's name origins and host names too). A private session's log, with them, goes with
its directory.

**A host's lines are collapsed and capped for the log's sake**: a repeated line is counted, and a host keeps 60 lines a minute ([`DESIGN.md`](DESIGN.md) says how, and why 60 is provisional).

**A failure that is not a crash is a note, and what else it said is a log line.** A node that does not start, a site's files
that could not be checked or a page that could not be saved shows the person words and leaves no crash record, so a report
could not be about it. The code that shows such a failure calls `noteProblem` from [`problem-hook.ts`](problem-hook.ts) with
the area (`ipfs-node`, `light-client`, `app-setup`, `app-install`, `load`, `page-tools`, `update`, `import`, `startup`, `integration`), the words it showed, a short reason code and, apart, the detail (`failureDetail` makes it from a caught error), and opens
`orivon://report` at `problemReportPath(id)` when the person asks to report it: a sheet notes its failure as it is shown, and its
Report this problem button, which names no note (only main knows which the sheet is about), opens the form there. The hook is filled when diagnostics starts and
does nothing before and in a unit test, so a failure surface imports it and not the service, as the cards that report a
crash import [`crash-lookup.ts`](crash-lookup.ts). A note holds the area, the words, the code, when it was first and last
noted and how many times, and nothing else, because the report's `diagnostics` block promises no address, path or free text (the one exception is the website names of `web-fetch-hook.ts`, which the preview shows with the rest before anything is sent):
what Orivon shows is its own fixed wording, so it can travel there, and a scheme-prefixed address in the words is replaced
rather than sent. The detail (an error's message, the first five frames of its stack, a state the person did not see) goes
into one `[problem <id>]` console line instead, which reaches the log with its own box and wording, the scrub and the `~`
redaction. Noting the same area and words again keeps the note's id, so a card redrawn many times links to one note, and
writes the line again only after a minute, so a failure that loops cannot fill the 1000-line ring. The notes are the
newest 30 and live in memory for the run: a failure is worth reporting while the person is looking at it, and a file of
them would outlive the build that explains them. When a report is about a note and the ring has since lost its line, the
log starts with that line, kept with the note, so the detail is not gone before it is read.

**A report states where each node stood, in words and a flag.** The `diagnostics` block lists the IPFS node, the
Swarm node and the Nym tunnel as the Available networks popup shows them: the status word on the card, how the card counts (its
tone) and whether the person switched it on. Nothing else about a node goes in it, no address, port or message, and
`buildDiagnostics` copies those four fields and no more, so a reader that knows more cannot widen it. `report-runner.ts` reads it at
the moment the page asks, through `network-hook.ts`, so this folder does not import the networks folder; a report made before the
popup's source is built, or in a unit test, lists none. When the block is over its size the group goes after the screens
and before the problems of the run.

**A report states a holder's budget as a number, or as `no limit`.** `browser.metered` holds, for each metered group used or refused today, the kind of holder, the group, the use, the calls refused and the budget: the largest the holder's grants give, `no limit` for an integration while the person has set none, and null once the grant is gone. A site's use of an integration's group through it is one more kind, `site-through-integration`: the use is the site's, the budget the figure it is held to, and `figure` says whether the person set it (`set`) or the site is held to the share of the integration's budget a site not asked gets (`unasked`); it names neither the site nor the integration, and carries no refusals, which the integration's own reading counts.

**A report tells the last twenty loads that ended by their kind, never by name.** The `diagnostics` block lists, newest first, each load of a name a protocol serves: the namespace of a protocol every Orivon has built in (`.eth`, `ipfs:`, `ipns:`, `bzz:`, else `installed`), whether it loaded or failed, its time in milliseconds, and for each step its stage, who did it (only when it is a built-in resolver or row of the load order, else `installed`), how it ended and how long it took. No host, page, label or line a step said, and no time of day, so a report tells no more of what the person browsed than that it loaded names of those kinds and how slowly. `buildDiagnostics` copies those fields and no more, `load-hook.ts` is how it reads them (filled by [`../verifier/load-progress-events.ts`](../verifier/load-progress-events.ts)), and the group goes before the integrations' verdicts when the block is over its size.

**One line says where a page load's time went** (`load-line.ts` of the verifier host): the stages, who did each step and when,
never what was opened.

**What else reaches the log, besides what main prints.** Each line below is written through `console`, so it passes the same `scrub`,
ring, file and redaction as any other. A line about a tab names its page by its origin at most (an app tab's line adds the path):
never a query, a fragment, a typed value or a website's own text.
- *Orivon's own pages.* A warning or an error that the window UI, an overlay, the new tab or an `orivon://` page prints, and a preload
of theirs that throws, is written as `[renderer:<page>] ...` (`shell-page-log.ts`). Whether a page is Orivon's own is read from its
address when the event fires, so a tab that goes to `orivon://settings` and back is covered only while it shows that page. A website's
output is never written, because it can carry what the person browses; an app tab's own failures are `[orivon][app <origin and path>]`
lines of [`app-tab-watch.ts`](../shell/app-tab-watch.ts). A page's lines have a budget a minute: [DESIGN.md](DESIGN.md).
- *A process that ended.* `[orivon][renderer]` for a page process (what it was, why, its exit code, and for a website's or an
extension's page the origin it showed) and `[orivon][child]` for the GPU, a utility or the network service (type, service, name, reason,
exit code), each written together with the crash record. An end that is part of the course of things (`isOrdinaryEnd`) writes neither.
- *A tab that failed to load, or stopped answering.* `[orivon][load]` for a main frame that failed (Chromium's error name and number, and
the origin; a cancelled navigation is not one), and two `[orivon][tab]` lines for a page that stops responding and for its recovery with
how long it lasted; a page waiting on its own alert is not hung. These are written in `../shell/` (`tab-log-lines.ts`).
- *The start.* One `[orivon][startup]` line, with one JSON record after it, once the first window is shown and its first tab has loaded (or
after 60 seconds, with what exists): the named moments of the start in milliseconds since the process was created, and how long each
subsystem's start hooks took, by subsystem and phase (`../startup/startup-marks.ts`). A subsystem that fails is a line of its own.
- *An error that ends the process.* `start.ts` writes an uncaught exception and an unhandled rejection of main to the log, records them
and exits.

**The first line of a log file says what the run was.** `logs/current.log` and `previous.log` begin with `--- Orivon log of run <id> ---`
and, after it on the same line, the Orivon version and build, the channel, the platform, architecture and system release, the Electron and
Chromium versions, whether it was packaged, whether it was a private session, and the names (never the values) of the `ORIVON_*`
environment switches that were set (`run-facts.ts`, read in `diagnostics-runner.ts`). The line is not in the ring, which holds only what
the run printed: a report of the run still going carries the same facts in its `diagnostics` block, and a report of the previous run
carries this line as the first line of its log.

**A report leaves only when the person presses Send.** `ORIVON_TELEMETRY=off` and the telemetry consent do not
govern it: it is the person's own act, with its own preview. The page never assembles what is sent. `report-domain.ts` builds the body from the choices on the form, shows that same body as the preview
(the dump as its size), and posts it, so the two cannot differ. The facts and the log are taken once when the page
asks for its state and kept for that page, because a clock reading that changed between preview and send would make
the preview not the report.

**The report ID is reused only for the same text.** A failed send keeps its ID, so a retry of the same report is
counted once by the server (a repeated ID answers 204 and stores nothing). Changed text gets a new ID, because the
server would otherwise drop the edit as a repeat.

**Native dumps stay on this computer.** `crashReporter.start({ uploadToServer: false })` runs in the `diagnostics`
subsystem's `beforeReady`. Measured on Electron 44 on Linux (a main-process `process.crash()` and a
`forcefullyCrashRenderer()`): `app.getPath('crashDumps')` is `<userData>/Crashpad`, so it follows the profile's own
directory and a private session's; a dump is `Crashpad/pending/<uuid>.dmp` with a `<uuid>.meta` beside it (about
250 KB for the main process, 110 KB for a renderer), and with uploads off it stays in `pending` (`completed/` stays
empty). Its modification time is the moment of the crash. `dump-files.ts` also reads `completed/` and `reports/`, as
macOS and Windows keep theirs, not measured here. A dump belongs to the crash record written within
60 seconds of its modification time; a main-process native crash leaves no record of its own, so the next start writes
an `unclean-exit` record dated at the dump. The newest 10 dumps are kept and any older than 30 days are deleted at
every start. A dump goes into a report only when the person ticks its box, at most 5 MiB. **An integration host page's crash keeps its
record and no dump:** a host page may hold secrets in memory (an Account's recovery phrases while it signs), and a minidump holds the memory a process's threads point at, so the dump nearest a
`renderer` record of the process `integration-host` is deleted when the record is written, when a report asks for the crash's dump
and at every start, and `dumpOf` answers none for it (the page then offers no box). A dump of another process written within a minute of the host's record goes with it, because a dump's time cannot say which process wrote it.

**An unclean exit and a fatal error are one event.** The marker is removed at `will-quit`, so `app.exit()` and a crash
leave it behind. A fatal error (`start.ts` calls `recordFatal` before `app.exit(1)`, and so does the start that stops on a
critical subsystem's failure, before its dialog) already wrote a record, and the
next start does not add an unclean-exit record for the same run. A renderer crash does not count: it says nothing
about whether the browser itself ended well. A run the window system ended is `display-lost` ([`DESIGN.md`](DESIGN.md)).

**The redaction is the home directory and the secrets main has noted.** `~` replaces the home directory in every string
sent and in the preview. A username elsewhere (a path under `/Users` of another account, a name in a page address) is not
found by it, which is why the page address is a box that is off by default. [`secret-scrub.ts`](secret-scrub.ts) keeps what
main has told it is a secret (today the parts of the Ethereum server addresses the person typed, which may hold a key) with
what shows in its place; `DiagnosticsService.log` and `record` apply it to a line and a crash before they keep it, and
[`report-payload.ts`](report-payload.ts) applies it to every field before a field is cut, so a secret cut in two by a limit
cannot survive half. Text of the person's that no one told it about, a secret under four characters and a page's own
content are not covered.

**An address in a log line is cut.** A report's log lines lose every site name and path (`address-redact.ts`), and the log on disk names a page
that failed to load by its site alone ([`DESIGN.md`](DESIGN.md)).

**WebGPU is ruled out here, never ruled in.** [`webgpu-state.ts`](webgpu-state.ts) answers `available` only when a page reports an adapter, and gives a reason only when the inputs show it; the entry sits in the report's `gpu` group, with the X11 reading under `gpu.x11Vulkan` ([`DESIGN.md`](DESIGN.md) has the rules).

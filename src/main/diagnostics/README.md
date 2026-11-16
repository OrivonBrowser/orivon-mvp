# `src/main/diagnostics/`: the browser's record of its own health, and the bug report

**What lives here.** What Orivon keeps on this computer about its own crashes, and the report a person may send
about one. `log-ring.ts` and `log-file.ts` keep the main process's console output (newest 1000 lines in memory,
`logs/current.log` on disk), and with it every line Orivon's utility processes print: `host-output.ts` turns a host's
piped output into console lines and `host-fork.ts` forks every host that way; `crash-records.ts` and `crash-store.ts` the crash records (`crashes.json`, newest 30,
dropped after 30 days) and the run marker (`running.json`) that says whether the last run ended in an orderly quit;
`dumps.ts` and `dump-files.ts` the native crash dumps Crashpad leaves; `problem-notes.ts` the failures Orivon showed
that are not crashes, kept in memory for the run, and `problem-hook.ts` the way another folder notes one and links to a
report about it; `request-id-notes.ts` the note of a `use.call` or `use.stream` a page sent under an id it still had open (a count for each method, area `broker`, never the id, the page or the code; `../../broker/transport/ipc-subsystem.ts` wires it); `network-hook.ts` how a report reads where each node Orivon runs stands, which `../networks/` fills; `publish-scan-hook.ts` how it reads what the checks before publishing did (counts and fixed words; `../publish-scan/` fills it); `publishing-hook.ts` how it reads what announcing and naming did (counts and fixed words, whether a relay is set, and a `keeping` block: whether announcing is on, where the secret that seals the IPFS node's keys stands, how the node said it keeps them, whether a plain key is left, whether the node is held for what it publishes, the counts of roots and names it keeps, its renewals by outcome and whether the record of the hold is blocked; never a content id, a key, a name or a label; `../announce/` fills it); `load-hook.ts` how it reads the last loads of a name that ended, which `../verifier/` fills from the loading screen's store (the kind of name, the outcome, how long each step took and the counts of files the page asked for after its document, with the time of the last; never the name, the page, a path or a line a step said); `pinning-hook.ts` how it reads what the person's pinning service was asked (counts and fixed words, and whether a service is set; `../pinning/` fills it); `integration-score-hook.ts` how it reads what the Web3 Score providers said of each integration and why a row has no verdict, which `../integrations/` fills (fixed words and numbers, a built-in named by its row and an installed integration by nothing); `agent-hook.ts` how a report reads the AI agent (the switch, the declaration id of the agent in use and whether it comes with the browser, whether a panel is open, how its work last ended), which `../agent-panel/` fills; `agent-summary.ts` restates the whole block field by field (the questions about the agent's plans, its single calls and the addresses it composed, as counts by how each ended), and `agent-model-calls.ts` holds the words a group of the agents' model calls may use (the kind of connection; the model, as the id a hosted service or the person's Claude Code lists, as a public family such as `llama3.1:8b` for an Ollama or other server of the person's, and otherwise `unlisted` or `other`; how each call ended; counts of tokens), which `model-hook.ts` has read from the call record (`../standards/agent-calls.ts`); `agent-task-text.ts` writes the built-in agent's last task as a report may carry it, redacted by the report's own redaction, then quoted under two marks that say the person included it (every kind of line break read as one) and cut to `MAX_INCLUDED_TASK_BYTES`, from what `agent-hook.ts`'s task reader read from the agent's session, which `../agent-panel/` fills and `report-domain.ts` asks for only when the box is ticked; `builtin-agent-reading.ts` what a report states of the built-in agent (its bundle, what it keeps and the counts of how its tasks ended), restated field by field;
`swarm-node-hook.ts` how it reads the Swarm node's chain and key, which `../verifier/` fills (whether a chain is configured, where the key stands in fixed words, whether a plain key of an earlier version is still kept, and the node's calls for the chain counted by function and outcome: never an address, a key or a password); `log-read-hook.ts` how it reads how the reads of logs over a range of blocks ended on each chain (answered, checked in pieces, refused in words, failed: counts only), which `../standards/` fills; `name-change-hook.ts` how it reads how the changes of where a `.eth` name points ended (a count for each fixed ending, `browser.nameChanges`, and a count for each fixed word of what the judgement of the name found, `browser.nameJudgements`: never a name, an address, a resolver, a value or a hash; `../names/` fills both); `name-router-hook.ts` how it reads the name router's table (`browser.nameRouter`: the top-level domains on the integration path, those on the engine path and the path of every other name, at most 100 of each, and how many hosts hold a decision, and what each front that carries an integration-path host did (`fronts`: `name`, `tunnel`, `relay` and `reach`, each with its counts of hosts served, dialled by address, dialled by name and refused, and the fixed word for its last refusal; `../route/integration-counts.ts` fills it); never a host; `../verifier/` fills the table); `send-lookup-hook.ts` how it reads how the wallet's send form looked a recipient up and rechecked it (`browser.walletSends`: a count for each fixed ending, namely answered, proven, no account, invalid, unavailable, timeout, limit, closed, a typed address taken or refused, a send begun, a recheck that found the same account, a changed one or none, and how each send ended: not started (stale, invalid, busy, unavailable, refused), paid, declined, the tab went elsewhere, the page was closed, failed, unread, expired, or stopped by the name read again; never a name, an account, an answerer or an id; `../wallet/` fills it); `name-lookup-hook.ts` how it reads how the lookups of a name ended, its records and the account it is paid to counted together (answered, refused for being answered off the chain by a lookup that follows no offchain gateway, failed: `browser.nameLookups`, counts only, never a name, a record or a gateway; `../standards/` fills it); `web-fetch-hook.ts` how it reads which websites integrations and the AI agent read for the person (for each integration and website: the integration's declaration id, the website's scheme, name and port, how many reads ended each fixed way and the bytes that came, and how many reads of the run took each road as counts alone; never an address past the website or a word of a page; `../standards/web-fetch/` fills it, and it is the one reading here that names an address, a website's, which the Technical details hint says).
`diagnostics-service.ts` composes them for one run. `shell-page-log.ts` writes the errors of Orivon's own pages to the log (with `minute-cap.ts`, which bounds a page's lines a minute),
`shell-console.ts` is the text of those lines and of the lines for a process that ended, and `run-facts.ts` is the first line of a log file. The report: `diagnostics-facts.ts` shapes the `diagnostics` block (`light-client-facts.ts` holds what it states of the light clients: the servers the person named, as counts, and how the reads of logs ended), `metered-readings.ts` picks which sockets, metered groups and budget changes it lists, `gpu-reading.ts` parses what Chromium reports about the graphics setup (the feature map, the device list and the names of a device) for every reader of it, `webgpu-state.ts` says whether WebGPU works and why not (the block carries its state and reason code; `orivon://gpu` shows its sentence; the block also carries the WebGPU question's default and how many sites are allowed and blocked for it, counts only, `siteAnswerCounts`; and, for the Ethereum and Gnosis Chain light clients, how many servers of their own the person named, `reportedOwnServers`, counts only and none while Orivon's are chosen), `report-payload.ts` builds the body and cuts
every field to the length the server accepts, `address-redact.ts` cuts an address in a log line to its scheme and the kind of its site, `report-text.ts` writes the Markdown for "Copy as text",
`report-channel.ts` posts and reads the status, `sent-reports.ts` keeps the list of what was sent, and
`report-domain.ts` is what [`orivon://report`](../../renderer/pages/report/) may ask. `diagnostics-runner.ts` and
`report-runner.ts` connect all of it to Electron. Everything is under `<userData>/diagnostics/`, so a private
session's copy is removed with its directory.

**Tied to Electron, in the two runners and `host-fork.ts`.** `diagnostics-runner.ts`, `report-runner.ts` and `host-fork.ts` import `electron`; the rest
is pure, or reads and writes plain files, and runs under plain vitest.

**Durable: `gpu-reading.ts` and `webgpu-state.ts`.** `webgpu-state.ts` is a pure function over the platform, the desktop session, the Ozone platform, Chromium's feature statuses and the graphics devices (as `gpu-reading.ts` parses them), and takes the page's adapter result, what the WebGPU-on-X11 setting did in this run, whether the window is private (where that setting's switch is locked), and whether the WebGPU default for sites is Block (so that its X11 sentence does not say a site is asked), as arguments; a report's page (`orivon://report`) asks for an adapter as the Graphics tab does and sends the outcome with its request for the facts. Its reasons are Chromium's own, so they change with a Chromium update (`docs/planning/webgpu-plan.md`); the names it matches (`webgpu`, `gpu_compositing`) are the ones `app.getGPUFeatureStatus()` returns. On Linux it decides by the Ozone platform and does not read `webgpu_on_vk_via_gl_interop`, which reads enabled on real graphics cards where no adapter exists. Reading those values is tied to Electron and done in `../info/about-runner.ts` and `report-runner.ts`.

**What it depends on.** `electron` (the runners); [`../pages/`](../pages/) (the internal-domain type, the page ids);
[`../shell/`](../shell/) (the window registry and the shell scheme, types and one constant, `tab-tunnel-facts.ts`'s counts of the tabs' tunnel choices, which reach `../route/` for the choice names, and `tab-log-lines.ts`'s reduction of an address to its origin); [`../dev/dev-mode.ts`](../dev/dev-mode.ts) (whether developer mode is on, for the build's channel); [`../route/found-domains-subsystem.ts`](../route/found-domains-subsystem.ts) (`isFoundHost`, which `report-runner.ts` hands to the report); [`../settings/`](../settings/)
(the setting names, to pick which ones a report states); [`../graphics/`](../graphics/) (`x11-vulkan-runner.ts`'s reading of what the WebGPU-on-X11 setting did in this run and its one answer to which Ozone platform Orivon draws through, which `report-runner.ts` hands to the report; `x11-vulkan.ts`'s rule for where the setting is offered and its reading type, which `webgpu-state.ts` and `diagnostics-facts.ts` use); [`../../telemetry/mode.ts`](../../telemetry/mode.ts) (where
reports go, and the test-build override); [`../../builtin-agent/last-task.ts`](../../builtin-agent/last-task.ts) (the shape of the last task and its byte bound: types and constants, which `agent-task-text.ts` uses); [`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts) (the write that lands whole or not at all); [`../../broker/policy/origin.ts`](../../broker/policy/origin.ts) (`originFromSenderFrame`, the origin a frame speaks for, which `prompt-api-ipc.ts` reads to count a word under websites); [`../registry.ts`](../registry.ts) (the `Subsystem` type); [`../sessions/network-service-restart.ts`](../sessions/network-service-restart.ts) (`isNetworkServiceEnd`, which tells the network service's end from another process's, since Orivon never ends that one itself, and `RestartCounts`, the shape of the restart counts a report states) and [`../sessions/network-service-hold.ts`](../sessions/network-service-hold.ts) (the process's one hold, whose counts `report-runner.ts` reads); [`../route/proxy-mirror/mirror-status.ts`](../route/proxy-mirror/mirror-status.ts) (whether the system's proxy settings are copied into the sessions, and why not, as fixed words); [`../../protocols/verifier-host/light-client/endpoint-mask.ts`](../../protocols/verifier-host/light-client/endpoint-mask.ts) (`MASK`, the one mask every shown address and every scrubbed secret goes through, which `secret-scrub.ts` and `address-redact.ts` import and nothing else of the host); [`../../protocols/account-signer/protocol.ts`](../../protocols/account-signer/protocol.ts) (`SIGNER_SERVICE_NAME`, the one constant, so `dumps.ts` knows the signer's crash by the name the record carries).

**What it must never import.** [`../../renderer/`](../../renderer/), and anything that could reach the person's
files, passwords or browsing: a report is built from the facts passed to it, never from a store read here.

**Owner stream.** `shell`.

## Design notes

**What a utility process prints is main's log.** A host forked with Electron's default output would print past main, to the app's own
stderr: in a terminal that is seen, but a packaged Windows app has none, and no report could hold it. `hostForker` forks the
verifier host, each local node's host, the Nym tunnel's host and the decoder host with `stdio: 'pipe'` and `HostLog` writes each line to main's
console as it arrives, so it passes through the same `scrub`, ring, file and redaction as any line of main's, and from a terminal it
still appears once, written by main. A host's stdout is written at `log` and its stderr at `warn`, so a `console.error` of a host
reads as a `WARN` line; a line that does not begin with the host's own tag (`[verifier]`, `[ipfs-node]`, `[swarm-node]`,
`[nym-tunnel]`) gets it put in front, and an indented line stays under the line before it. A line is not cut before the scrub: a
key main has noted can straddle the length the ring keeps, so the scrub sees the whole line and `logLines` cuts after it (only a
line that never ends is written in pieces, at four times that length, so memory does not grow). A last line with no newline is
written when its stream ends, not when the process exits: Electron ends the streams itself and output can still be in the pipe at
`exit`, so a crash line split across reads stays one line; a stream still open 2 s after the exit is read as ended. The pipe is
always read to its end: a host whose pipe nobody empties stops. A host's lines tell no more than main's: the light client's are
cleaned in the host of the servers the person typed, the scrub covers any key main has noted, the home folder becomes `~` in a
report, and the rest are counts, durations, sizes, the host names of Orivon's own gateways, or the text of an unexpected failure,
which can name a site or a file, as the report says of any line (main's name origins and host names too). The Nym tunnel's host is
the one that also runs code that prints what it likes, and is treated apart (below). A private session's log, with them, goes with
its directory.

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
`ORIVON_IPFS_NODE_LOG`, `ORIVON_SWARM_NODE_LOG`, `ORIVON_NYM_TUNNEL_LOG`, `ORIVON_DECODER_HOST_LOG`, each `=1`) is on is neither collapsed, capped nor
filtered: a developer running from a terminal sees everything the host prints. The 60 is *provisional*. A host writes mainly one
line per site mounted, one per file of 256 KiB or more and one per failure, so only a failure flood reaches 60 a minute.
Measured on a source run of the Swarm end-to-end spec (six Swarm sites mounted and one large file read in 13 s), the verifier host
wrote 6 lines, 4 of them within one second, beside 3 of main's own; the smoke run, which loads no `.eth` name, made it write none,
and the IPFS node, Swarm node and Nym hosts ran in neither. A real person's log would settle the number.
The decoder host's and the account signer's own code print nothing, so each asks for 4 a minute (`QUIET_HOST_LINES_PER_MINUTE`): the
four hosts that talk at 60 and these two together stay under a quarter of the ring, which `host-fork.test.ts` checks against the forks
it finds. A crash still reaches the log: past the allowance the minute's last entries are written when it ends.

**The Nym tunnel's host writes only its own lines to the log.** The WebAssembly library the host runs passes its own strings to
`console.error` and `console.warn`, and they can name where a Nym-routed app connects, which is what Nym exists to hide. Every line
the host's own code writes begins with `[nym-tunnel]`, its unhandled-rejection handler included; `HostLog`'s `onlyTagged` counts
the others and leaves them out, and one line a minute says how many came "from the Nym library". What Node prints itself when the
host crashes carries no tag and is left out as well: the supervisor reports the exit and its code. This is a `HostLog` option, not
Nym code here, so another host that runs a library can ask for it.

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

**A report states where each node stood, in words and a flag.** The `diagnostics` block lists the Ethereum light client, the IPFS node, the
Swarm node and the Nym tunnel as the Available networks popup shows them: the status word on the card, how the card counts (its
tone) and whether the person switched it on. Nothing else about a node goes in it, no address, port or message, and
`buildDiagnostics` copies those four fields and no more, so a reader that knows more cannot widen it. `report-runner.ts` reads it at
the moment the page asks, through `network-hook.ts`, so this folder does not import the networks folder; a report made before the
popup's source is built, or in a unit test, lists none. When the block is over its size the group goes after the screens
and before the problems of the run.

**A report states a holder's budget as a number, or as `no limit`.** `browser.metered` holds, for each metered group used or refused today, the kind of holder, the group, the use, the calls refused and the budget: the largest the holder's grants give, `no limit` for the AI agent that comes with the browser while the person has set none, and null once the grant is gone. A site's use of an integration's group through it is one more kind, `site-through-integration`: the use is the site's, the budget the figure it is held to, and `figure` says whether the person set it (`set`) or the site is held to the share of the integration's budget a site not asked gets (`unasked`); it names neither the site nor the integration, and carries no refusals, which the integration's own reading counts.

**A report counts the daily budgets the person set, not whose.** `browser.budgetChanges` holds, for each kind of holder (site,
integration, extension), how many budgets were set this run: read from the broker at the moment the page asks, a kind nobody set one
for says nothing, and neither a holder nor a number is in it.

**A report tells the last twenty loads that ended by their kind, never by name.** The `diagnostics` block lists, newest first, each load of a name a protocol serves: the namespace of a protocol every Orivon has built in (`.eth`, `ipfs:`, `ipns:`, `bzz:`, else `installed`), whether it loaded or failed, its time in milliseconds, and for each step its stage, who did it (only when it is a built-in resolver or row of the load order, else `installed`), how it ended and how long it took. No host, page, label or line a step said, and no time of day, so a report tells no more of what the person browsed than that it loaded names of those kinds and how slowly. `buildDiagnostics` copies those fields and no more, `load-hook.ts` is how it reads them (filled by [`../verifier/load-progress-events.ts`](../verifier/load-progress-events.ts)), and the group goes before the integrations' verdicts when the block is over its size.

**What else reaches the log, besides what main prints.** Each line below is written through `console`, so it passes the same `scrub`,
ring, file and redaction as any other. A line about a tab names its page by its origin at most (an app tab's line adds the path):
never a query, a fragment, a typed value or a website's own text.
- *Orivon's own pages.* A warning or an error that the window UI, an overlay, the new tab or an `orivon://` page prints, and a preload
of theirs that throws, is written as `[renderer:<page>] ...` (`shell-page-log.ts`). Whether a page is Orivon's own is read from its
address when the event fires, so a tab that goes to `orivon://settings` and back is covered only while it shows that page. A website's
output is never written, because it can carry what the person browses; an app tab's own failures are `[orivon][app <origin and path>]`
lines of [`app-tab-watch.ts`](../shell/app-tab-watch.ts). A page may write 20 lines a minute, so one that fails in a loop cannot push the
rest of the 1000-line ring out; the others are counted and one line says "N more messages in the last minute were left out". The 20 is
*provisional*: a page's real failure rate is unmeasured, and a report in which a page's first 20 lines hid the cause would settle it.
- *A process that ended.* `[orivon][renderer]` for a page process (what it was, why, its exit code, and for a website's or an
extension's page the origin it showed) and `[orivon][child]` for the GPU, a utility or the network service (type, service, name, reason,
exit code), each written together with the crash record. An end that is part of the course of things (`isOrdinaryEnd`) writes neither.
- *A tab that failed to load, or stopped answering.* `[orivon][load]` for a main frame that failed (Chromium's error name and number, and
the origin; a cancelled navigation is not one), and two `[orivon][tab]` lines for a page that stops responding and for its recovery with
how long it lasted; a page waiting on its own alert is not hung. These are written in `../shell/` (`tab-log-lines.ts`).
- *The start.* One `[orivon][startup]` line after the subsystems have started: how long their hooks took together and the three slowest
by subsystem and phase (`../subsystem-timing.ts`). A subsystem that fails is a line of its own.
- *An error that ends the process.* `start.ts` writes an uncaught exception and an unhandled rejection of main to the log, records them
and exits.

**The first line of a log file says what the run was.** `logs/current.log` and `previous.log` begin with `--- Orivon log of run <id> ---`
and, after it on the same line, the Orivon version and build, the channel, the platform, architecture and system release, the Electron and
Chromium versions, whether it was packaged, whether it was a private session, and the names (never the values) of the `ORIVON_*`
environment switches that were set (`run-facts.ts`, read in `diagnostics-runner.ts`). The line is not in the ring, which holds only what
the run printed: a report of the run still going carries the same facts in its `diagnostics` block, and a report of the previous run
carries this line as the first line of its log.

**A report leaves only when the person presses Send.** Nothing here sends on its own, and `ORIVON_TELEMETRY=off` and
the telemetry consent do not govern it: it is the person's own act, with its own preview. The page never assembles
what is sent. `report-domain.ts` builds the body from the choices on the form, shows that same body as the preview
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
empty). Its modification time is the moment of the crash. `dump-files.ts` also reads `completed/` and `reports/`, where
macOS and Windows keep theirs, which has not been measured here. A dump belongs to the crash record written within
60 seconds of its modification time; a main-process native crash leaves no record of its own, so the next start writes
an `unclean-exit` record dated at the dump. The newest 10 dumps are kept and any older than 30 days are deleted at
every start. A dump goes into a report only when the person ticks its box, at most 5 MiB. **The account signer's crash keeps its
record and no dump:** a minidump holds the memory its threads point at, and the process holds up to 64 seeds, so the dump nearest a
`child-process` record of `Utility:Orivon account signer` is deleted when the record is written, when a report asks for the crash's dump
and at every start, and `dumpOf` answers none for it (the page then offers no box). A dump of another process written within a minute of the signer's record goes with it, because a dump's time cannot say which process wrote it.

**An unclean exit and a fatal error are one event.** The marker is removed at `will-quit`, so `app.exit()` and a crash
leave it behind. A fatal error (`start.ts` calls `recordFatal` before `app.exit(1)`, and so does the start that stops on a
critical subsystem's failure, before its dialog) already wrote a record, and the
next start does not add an unclean-exit record for the same run. A renderer crash does not count: it says nothing
about whether the browser itself ended well.

**The redaction is the home directory and the secrets main has noted.** `~` replaces the home directory in every string
sent and in the preview. A username elsewhere (a path under `/Users` of another account, a name in a page address) is not
found by it, which is why the page address is a box that is off by default. [`secret-scrub.ts`](secret-scrub.ts) keeps what
main has told it is a secret (today the parts of the Ethereum server addresses the person typed, which may hold a key) with
what shows in its place; `DiagnosticsService.log` and `record` apply it to a line and a crash before they keep it, and
[`report-payload.ts`](report-payload.ts) applies it to every field before a field is cut, so a secret cut in two by a limit
cannot survive half. Text of the person's that no one told it about, a secret under four characters and a page's own
content are not covered.

**An address in a log line is cut to its scheme and the kind of its site, in the report only.** Electron, Node and Orivon's own code print
addresses through the console: a failed or refused load is `electron: Failed to load URL: <the page's whole address> with error: ERR_...`, which
Node writes with `console.error`, and the loader, the first visit and the verifier name the origin of a site or an app; a failed `use` call (`[use] <kind> use.call <code>.<fn> failed: <error>: <message>`) has no origin or argument. They reach the ring, and
the log box is ticked when the form opens while the page address is not, so a line is not allowed to say which page the person was on.
[`address-redact.ts`](address-redact.ts) turns every `scheme://` address in a log line into the scheme, a `••••` for the site's name with the last
label of a domain name kept (`https://••••.org/••••`, `http://••••.tunnelled/••••`, `ipfs://••••`, `file:///••••`) and `/••••` when anything follows the site:
its credentials, port, path, query and fragment are gone, since each can name the page or hold a token. What stays is what a developer reads a
line for: the error name, the scheme (which network failed), whether the site was a name on the web, an `.eth` name or a name under a domain found for a proxy (that domain is kept whatever its length, since the report's own lines name it), or no domain
at all (a content identifier, an address), and a loopback address whole with its port (which local service failed). The names of Orivon's own pages (`orivon://settings`)
stay. `report-payload.ts` applies it to the log's lines beside the home directory, so `logs/current.log` on this computer keeps the whole address,
and one pass over a line already cut changes nothing. The page address the person ticks, the description they wrote and the crash's message and
stack are not cut: the first two are the person's own words, and a stack names Orivon's own files by address. A host name or a path that is not
written as `scheme://` (a bare `vitalik.eth`, `/ipfs/<cid>/x`) is not found, and a private window's pages are cut the same way when the person
ticks a log that starts unticked.

**WebGPU is ruled out here, never ruled in.** Main cannot ask for an adapter, so [`webgpu-state.ts`](webgpu-state.ts) answers `available` only when a page reports that it got one (the About page does). With no page, a computer where Chromium shows no block reads `unknown`, in a report too. A reason is given only when the inputs show it: a missing device list is not "no graphics card", an unnamed Ozone platform is not an X11 session, and on Windows only Chromium's own status for WebGPU says pages are drawn on the processor, since compositing can fall back to it while WebGPU still works (a computer with only Microsoft's software renderer, WARP, reports `unavailable_software` and gives a page no adapter). When more than one reason holds, the one that holds on any session comes first (pages drawn in software), then the session or maker, then Chromium's own "off". The entry sits in the report's `gpu` group beside the features, and survives the shrink step that drops the features: it is the short form of them. On X11 the run's own reading of the WebGPU-on-X11 setting decides what is said: with the switches on, X11 is not blamed for every card and only a page that got no adapter says Vulkan found none (`x11-vulkan-no-adapter`); a revert Orivon recorded is the reason, before the processor check, because a bad run is what leaves pages drawn there (`x11-vulkan-reverted`). The report carries the setting's value at the start and the revert's time and word under `gpu.x11Vulkan`.

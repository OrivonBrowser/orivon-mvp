# `src/main/networks/`: the Available networks popup

**What lives here.** What the toolbar's Available networks button shows and does: a card for each network node that runs
on this computer (each installed row that says it runs here, whoever made it) and one for the Nym tunnel, with a status word, a switch,
one sentence on what the node does for the person (its package's summary), and the figures known of it. Under them, a card for each installed integration, and for the built-in Account, that is failing or waits for the person, with a button into the Integrations page. A node's card that failed, and the card of an integration that failed or that Orivon could not start, also offer a report about it.
Ten files, from the facts to the window:

| File | What it is |
|---|---|
| `networks-view.ts` | pure: the facts of the nodes, the Nym tunnel and the installed integrations in, the cards and the toolbar dot out (statuses, notes, figures, the colour of the dot) |
| `node-rows.ts` | pure: the installed network nodes that run on this computer as the popup reads them, one for each declaration: its words, its health, whether a row of "Load sites from" reads through it, its host's process |
| `networks-problems.ts` | pure: the Nym card when it failed, and the facts it was built from, in; the problem to note (area, the card's words, a short code, the detail) out |
| `networks-source.ts` | gathers the facts from injected sources, builds the view, notes the Nym card when it failed and each node or integration that failed (by its row's id, through `../integrations/integration-problems.ts`), and moves a card's switch by the rows or the setting Integrations and Settings use for the same thing; Electron-free |
| `nym-watch.ts` | Nym as the popup reads it: joins the routes' Nym on the first read or subscription that finds the routes published, so a subscription made earlier is not lost; also the default tunnel and the active tunnel integration as the routes read them, which the cards name; Electron-free |
| `networks-runner.ts` | the one file that touches live things: the registry's node rows, their health, icons and host processes, Nym and `app.getAppMetrics()`; it also tells diagnostics where to read the cards' state for a report |
| `builtins-runner.ts` | the same live things for the built-in integrations: the rows that mirror a setting or an extension, and the health every row reports (`ctx.integrationHealth`), over the conditions each service registered for the rows it runs |
| `networks-panel.ts` | the popup, on `../permissions/popover-view.ts`; it registers `networks-ipc.ts` on the popup it builds |
| `networks-ipc.ts` | the popup's command channel: the cards, a card's switch, and the pushes while it is open |
| `integration-actions.ts` | what Review and Remove do on the card of an integration that waits for the person to accept its publisher: Review is the update service's, Remove asks first and then removes |

**Tied to Electron.** `networks-runner.ts`, `builtins-runner.ts`, `networks-panel.ts` and `integration-actions.ts` (through `../consent/ask-caller.ts`) import `electron`, and `networks-ipc.ts` names its types;
the other three are pure and run under plain vitest.

**The sender of a command is checked twice.** `networks-ipc.ts` registers on the `ipc` of the popup's own view, so the
handler goes with the view and each window has its own, and it verifies `event.senderFrame` before doing anything,
because a webContents' handlers hear every frame in it: the popup's top frame by identity, and a committed URL that is
the one address the view was built to show, since a `WebFrameMain` reference kept past a navigation Electron re-points
elsewhere would otherwise still pass identity alone.

**What it depends on.** [`../diagnostics/`](../diagnostics/) (`problem-hook.ts` and the `NewProblem` type, to note a card that failed and find the report about it; `network-hook.ts`, which the runner fills), [`../integrations/integration-problems.ts`](../integrations/integration-problems.ts) (the note of an integration that failed, which the Integrations page shares), [`../integrations/builtins/tunnels.ts`](../integrations/builtins/tunnels.ts) (the row whose mark the Nym card shows), [`../verifier/`](../verifier/) (`node-route.ts`: whether the nodes leave through the tunnel), [`../integrations/node-readers.ts`](../integrations/node-readers.ts) (the nodes that run here, the rows that read through each, the switch), [`../integration-host/`](../integration-host/) (the process of a node's host), [`../route/`](../route/) (Nym's state, tunnels and process, as types and through
`ctx.routes`), [`../settings/`](../settings/) (the store and the keys), [`../permissions/popover-view.ts`](../permissions/popover-view.ts),
the top-level `channels.ts`, `../shell/theme-colors.ts`, [`../../protocols/local-node/`](../../protocols/local-node/) (types), and, for `builtins-runner.ts`,
[`../integrations/`](../integrations/) (the registry, the health and the mirrors it starts), [`../wallet/wallet-health.ts`](../wallet/wallet-health.ts) (how the built-in Account is doing), and, for `integration-actions.ts`, [`../consent/ask-caller.ts`](../consent/ask-caller.ts) and `ctx.integrationInstall`.

**What it must never import.** The broker, the loader, or anything that opens a connection: it reads what the nodes
report and writes a setting, nothing else; `builtins-runner.ts` also starts the registry's mirrors of settings and extensions, which write rows of the
registry and never a setting.

**Owner stream.** `shell`.

## Design notes

**A card's switch writes what Integrations or Settings uses for the same thing, and nothing else.** A node's switch sets On or Off the rows of "Load sites from" that read through the node (`../integrations/node-readers.ts`: a row whose reader asks for a code the node answers, or that is of the node's own site and reaches a program on this computer; never a row that reads the network alone) and leaves every other row and the order alone; a node no row reads through has its own row set; switched On, a node's own rows the person turned Off come back On too, except a row the revocation list names, and a node whose own row is Off while a row that reads through it is On is drawn with its switch Off and the note `<name> is turned off in Integrations.`, so one press turns it on. The same rule holds for every node, whoever made it, and no switch turns a gateways row on. Nym's switch writes `network.nym.enabled`. The nodes themselves
follow the rows through the same listener whichever door the change came from, so the popup, Settings and Integrations never disagree.
A switch that cannot move is disabled with its reason on the card: a node's while a file of the registry cannot be used, and Nym's while the default tunnel is the person's own SOCKS5 address or the tunnel they installed (the card then says which, and names the installed tunnel too when it carries the sites that chose it). The default tunnel is the one the routes read, so a saved choice of the installed tunnel that is no longer active reads as Nym, as the nodes' traffic does.

**Nodes start when a page needs them and sleep after ten minutes, and the card says so.** A node that is on and not running
is `Asleep`, never `Off`: `Off` is the person's switch, or a reason (the whole browser goes through the tunnel, a test build
serves the content itself), and the reason is on the card.

**The dot counts only what the person switched on, and the integration cards.** Red when such a node failed or an integration card says it
is failing, amber while one starts or syncs or an integration waits for the person (setup, or its publisher's OK), green while one runs,
nothing otherwise. The rule is one function of the cards (`dotOf`), whichever integration they stand for. It reaches the chrome through `ShellState` (`../shell/state/networks.ts`), from memory, so a
push never measures a process.

**A card that failed is noted when the popup shows it, and a press names only the card.** `networks-source.ts` notes a card with tone
`bad` when it builds the popup's view, never for the toolbar dot: the person is then looking at the failure, the moment
`diagnostics/problem-hook.ts` is for. A node's card is noted as an integration is, by its row's id with the health's reason, so the Health view of the Integrations page shares its note; the Nym card is noted by `networks-problems.ts`. The words are the card's name and status only (`Nym tunnel: Not running.`), the code is the exit code
(`exit-3`), the stage a tunnel says it stopped at, or else its state, and the note under the status goes in the detail, which reaches only
the log, with what the card does not say. The note is the process's own reason: it can name a server the person typed in Settings and it can change with each retry, so in the words it would put an address in the report's `diagnostics` block and make each
draw a new note. A failure that goes on is noted again once a minute, which keeps its line in the log and makes the note's count a length of time,
not the number of redraws. The source keeps the id of the Nym card's note and asks `integrationNotes` for a node's, and the popup's "Report this problem" sends the card's id (`nym`, or a node's row id):
`networks-ipc.ts` asks the source for the path, so a page cannot name a note, and the report page opens with that problem chosen. The
Nym card is noted here too, from the state `../route/` publishes, and `../route/` notes nothing itself, so one failure is one note.
A bug report also lists each card's status word, tone and switch at the moment it was made (`states()`), a node of the build named and any other node as `installed`.

**Nothing polls while the popup is closed.** The popup's IPC subscribes to the source and starts a two-second timer for the
figures when it is built, and stops both when the popup is destroyed. Memory and CPU come from `app.getAppMetrics()`, matched
by the process id the supervisor holds, or by service name when it has none; CPU and memory are absent until a second reading.

**An integration that does not work is a card, never a notice.** `integrationCards` keeps the installed rows that are on and whose health is
failing or needs setup, one card for a declaration however many codes it answers, in words (`Failing: did not answer 3 times`, `Needs
setup: no Bitcoin node`; for one Orivon could not start, the reason alone, since the person owes nothing). A built-in row is not here except the Account, and a node that runs on this computer is not here either, except while it waits for its publisher's OK (its card has no button for that): the cards above are the other rows that run. The card's button asks main to
close the popup and open the Integrations page at its Health view; the popup says only that it was pressed, and the address is fixed in
the main process. The dot goes red while a card says `Failing`, as it does for a node that failed, and amber while any other card shows.

**An integration that failed is noted when the popup shows its card, and the card says so only once the note was made.** `networks-source.ts`
gives the facts of every integration to `../integrations/integration-problems.ts`, which notes a row that is failing or that Orivon could not start
and forgets one that works again, with the same once-a-minute rule as a node's card. The words are fixed, since they reach a report's
`diagnostics` block: a built-in is named, and an installed integration is only `An integration you installed (Ethereum node): Failing.`,
never its name or its site, which go in the log. The Health view of the Integrations page notes through the same object, so one failure is one note
whichever of the two asks for a report. The card carries `canReport` only when diagnostics took the note (it can be off), and the press sends the
row's id: `reportPath` answers for an id that was noted and for no other, so a page cannot name a note.

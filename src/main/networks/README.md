# `src/main/networks/`: the Available networks popup

**What lives here.** What the toolbar's Available networks button shows and does: a card for each node Orivon runs
on this computer (Helios, the Ethereum light client, the IPFS node, the Swarm node, the Nym tunnel), with a status word, a switch,
one sentence on what the node does for the person, and the figures known of it. Under them, a card for each installed integration, and for the built-in Account, that is failing or waits for the person, with a button into the Integrations page. A node's card that failed, and the card of an integration that failed or that Orivon could not start, also offer a report about it.
Nine files, from the facts to the window:

| File | What it is |
|---|---|
| `networks-view.ts` | pure: the facts of the four nodes and of the installed integrations in, the cards and the toolbar dot out (statuses, notes, figures, the colour of the dot) |
| `networks-problems.ts` | pure: a card that failed, and the facts it was built from, in; the problem to note (area, the card's words, a short code, the detail) out |
| `networks-source.ts` | gathers the facts from injected sources, builds the view, notes each node's card that failed and each integration that failed, and moves a card's switch by the setting Settings uses for the same thing; Electron-free |
| `ipfs-sources.ts` | what the IPFS card reads of the load order: whether the node is the source IPFS is read from and whether public gateways are On, as the verifier's host is configured by them, over the rows the registry's integrations declare and never an earlier row's id |
| `nym-watch.ts` | Nym as the popup reads it: joins the routes' Nym on the first read or subscription that finds the routes published, so a subscription made earlier is not lost; also the default tunnel and the active tunnel integration as the routes read them, which the cards name; Electron-free |
| `networks-runner.ts` | the one file that touches live things: the verifier, the two nodes, Nym, the registry's health and `app.getAppMetrics()`; it also tells diagnostics where to read the nodes' state for a report |
| `builtins-runner.ts` | the same live things for the built-in integrations: the rows that mirror a setting or an extension, and the health every row reports (`ctx.integrationHealth`) |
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

**What it depends on.** [`../diagnostics/`](../diagnostics/) (`problem-hook.ts` and the `NewProblem` type, to note a card that failed and find the report about it; `network-hook.ts`, which the runner fills), [`../integrations/integration-problems.ts`](../integrations/integration-problems.ts) (the note of an integration that failed, which the Integrations page shares), [`../integrations/builtins/marks.ts`](../integrations/builtins/marks.ts) (the mark each node card shows), [`../verifier/`](../verifier/) (the light client view, the node subsystems, the traffic the
verifier host counted, process info), [`../route/`](../route/) (Nym's state, tunnels and process, as types and through
`ctx.routes`), [`../settings/`](../settings/) (the store and the keys), [`../permissions/popover-view.ts`](../permissions/popover-view.ts),
the top-level `channels.ts`, `../shell/theme-colors.ts`, [`../../protocols/local-node/`](../../protocols/local-node/) (types), and, for `builtins-runner.ts`,
[`../integrations/`](../integrations/) (the registry, the health and the mirrors it starts), [`../wallet/wallet-health.ts`](../wallet/wallet-health.ts) (how the built-in Account is doing), [`../integrations/builtins/network-nodes.ts`](../integrations/builtins/network-nodes.ts) (`HELIOS_NAME`, the name Helios's card shares with its row), and, for `integration-actions.ts`, [`../consent/ask-caller.ts`](../consent/ask-caller.ts) and `ctx.integrationInstall`.

**What it must never import.** The broker, the loader, or anything that opens a connection: it reads what the nodes
report and writes a setting, nothing else; `builtins-runner.ts` also starts the registry's mirrors of settings and extensions, which write rows of the
registry and never a setting.

**Owner stream.** `shell`.

## Design notes

**A card's switch writes what Settings or Integrations uses for the same thing, and nothing else.** The light client is `web3.lightClient`, the IPFS node
the IPFS rows of the load order in the registry of integrations (its switch moves the two rows, node On and gateways Ask, or node Off and gateways On, and leaves the other rows and the order alone), the Swarm node `web3.swarmNode` and Nym `network.nym.enabled`. The node itself
follows the setting through the same listener whichever door the change came from, so the popup and Settings never disagree.
A switch that cannot move is disabled with its reason on the card: the light client while the run was started with it forced
off, and Nym while the default tunnel is the person's own SOCKS5 address or the tunnel they installed (the card then says which, and names the installed tunnel too when it carries the sites that chose it). The default tunnel is the one the routes read, so a saved choice of the installed tunnel that is no longer active reads as Nym, as the nodes' traffic does.

**Nodes start when a page needs them and sleep after ten minutes, and the card says so.** A node that is on and not running
is `Asleep`, never `Off`: `Off` is the person's switch, or a reason (the whole browser goes through the tunnel, a test build
serves the content itself), and the reason is on the card.

**The dot counts only what the person switched on.** Red when such a node failed, amber while one starts or syncs, green while
one runs, nothing otherwise. It reaches the chrome through `ShellState` (`../shell/state/networks.ts`), from memory, so a
push never measures a process.

**A card that failed is noted when the popup shows it, and a press names only the card.** `networks-source.ts` notes a card with tone
`bad` when it builds the popup's view, never for the toolbar dot: the person is then looking at the failure, the moment
`diagnostics/problem-hook.ts` is for. The words are the card's name and status only (`IPFS node: Not running.`), the code is the exit code
(`exit-1`), the stage a node says it stopped at, or else its state, and the note under the status goes in the detail, which reaches only
the log, with what the card does not say. The note is the node's own reason: it can name a server the person typed in Settings, and the
light client's counts down to its next try, so in the words it would put an address in the report's `diagnostics` block and make each
draw a new note. A failure that goes on is noted again once a minute, which keeps its line in the log and makes the note's count a length of time,
not the number of redraws. The source keeps the id of each card's note, and the popup's "Report this problem" sends the card's name:
`networks-ipc.ts` asks the source for the path, so a page cannot name a note, and the report page opens with that problem chosen. The
Nym card is noted here too, from the state `../route/` publishes, and `../route/` notes nothing itself, so one failure is one note.
A bug report also lists each card's status word, tone and switch at the moment it was made (`states()`).

**Nothing polls while the popup is closed.** The popup's IPC subscribes to the source and starts a two-second timer for the
figures when it is built, and stops both when the popup is destroyed. Memory and CPU come from `app.getAppMetrics()`, matched
by the process id the supervisor holds, or by service name when it has none; CPU is absent until a second reading.

**An integration that does not work is a card, never a notice.** `integrationCards` keeps the installed rows that are on and whose health is
failing or needs setup, one card for a declaration however many codes it answers, in words (`Failing: did not answer 3 times`, `Needs
setup: no Bitcoin node`; for one Orivon could not start, the reason alone, since the person owes nothing). A built-in row is not here except the Account: the four cards above are the other built-ins that run. The card's button asks main to
close the popup and open the Integrations page at its Health view; the popup says only that it was pressed, and the address is fixed in
the main process. The dot goes amber while any card shows and stays red for a node that failed.

**An integration that failed is noted when the popup shows its card, and the card says so only once the note was made.** `networks-source.ts`
gives the facts of every integration to `../integrations/integration-problems.ts`, which notes a row that is failing or that Orivon could not start
and forgets one that works again, with the same once-a-minute rule as a node's card. The words are fixed, since they reach a report's
`diagnostics` block: a built-in is named, and an installed integration is only `An integration you installed (Ethereum node): Failing.`,
never its name or its site, which go in the log. The Health view of the Integrations page notes through the same object, so one failure is one note
whichever of the two asks for a report. The card carries `canReport` only when diagnostics took the note (it can be off), and the press sends the
row's id: `reportPath` answers for an id that was noted and for no other, so a page cannot name a note.

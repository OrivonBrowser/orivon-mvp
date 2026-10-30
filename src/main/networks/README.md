# `src/main/networks/`: the Available networks popup

**What lives here.** What the toolbar's Available networks button shows and does: a card for each node Orivon runs
on this computer (the Ethereum light client, the IPFS node, the Swarm node, the Nym tunnel), with a status word, a switch,
one sentence on what the node does for the person, and the figures known of it. Under them, a card for each installed integration, and for the built-in Account, that is failing or waits for the person, with a button into the Integrations page. Six files, from the facts to the window:

| File | What it is |
|---|---|
| `networks-view.ts` | pure: the facts of the four nodes and of the installed integrations in, the cards and the toolbar dot out (statuses, notes, figures, the colour of the dot) |
| `networks-source.ts` | gathers the facts from injected sources, builds the view, and moves a card's switch by the setting Settings uses for the same thing; Electron-free |
| `nym-watch.ts` | Nym as the popup reads it: joins the routes' Nym on the first read or subscription that finds the routes published, so a subscription made earlier is not lost; also the default tunnel and the active tunnel integration as the routes read them, which the cards name; Electron-free |
| `networks-runner.ts` | the one file that touches live things: the verifier, the two nodes, Nym, the registry's health and `app.getAppMetrics()` |
| `builtins-runner.ts` | the same live things for the built-in integrations: the rows that mirror a setting or an extension, and the health every row reports (`ctx.integrationHealth`) |
| `networks-panel.ts` | the popup, on `../permissions/popover-view.ts`, with its IPC (`../ipc/networks-ipc.ts`) |
| `integration-actions.ts` | what Review and Remove do on the card of an integration that waits for the person to accept its publisher: Review is the update service's, Remove asks first and then removes |

**Tied to Electron.** `networks-runner.ts`, `builtins-runner.ts`, `networks-panel.ts` and `integration-actions.ts` (through `../consent/ask-caller.ts`) import `electron`; the other three are pure and run under
plain vitest.

**What it depends on.** [`../verifier/`](../verifier/) (the light client view, the node subsystems, the traffic the
verifier host counted, process info), [`../route/`](../route/) (Nym's state, tunnels and process, as types and through
`ctx.routes`), [`../settings/`](../settings/) (the store and the keys), [`../permissions/popover-view.ts`](../permissions/popover-view.ts),
`../ipc/networks-ipc.ts`, `../shell/theme-colors.ts`, [`../../protocols/local-node/`](../../protocols/local-node/) (types), and, for `builtins-runner.ts`,
[`../integrations/`](../integrations/) (the registry, the health and the mirrors it starts), [`../wallet/wallet-health.ts`](../wallet/wallet-health.ts) (how the built-in Account is doing), and, for `integration-actions.ts`, [`../consent/ask-caller.ts`](../consent/ask-caller.ts) and `ctx.integrationInstall`.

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

**Nothing polls while the popup is closed.** The popup's IPC subscribes to the source and starts a two-second timer for the
figures when it is built, and stops both when the popup is destroyed. Memory and CPU come from `app.getAppMetrics()`, matched
by the process id the supervisor holds, or by service name when it has none; CPU is absent until a second reading.

**An integration that does not work is a card, never a notice.** `integrationCards` keeps the installed rows that are on and whose health is
failing or needs setup, one card for a declaration however many codes it answers, in words (`Failing: did not answer 3 times`, `Needs
setup: no Bitcoin node`). A built-in row is not here: the four cards above are the built-ins that run. The card's button asks main to
close the popup and open the Integrations page at its Health view; the popup says only that it was pressed, and the address is fixed in
the main process. The dot goes amber while any card shows and stays red for a node that failed.

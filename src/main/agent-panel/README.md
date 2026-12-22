# `src/main/agent-panel/`: the AI agent in the side panel

**What lives here.** The AI agent in use is an entry of the side panel in every window. It is an installed agent, or the one that
comes with the browser ([`../builtin-agent/`](../builtin-agent/)), which the entry treats alike. Choosing it from the picker, the
toolbar button or the shortcut shows the agent's panel page, a page of the agent's own bundle, in a view in the agent's host
session beside the page, under a frame the browser draws (the agent's name and site, the mode it is in, a full view, Stop). The built-in agent's
frame says it comes with Orivon where an installed agent's names its site. The agent's hidden
host is never started twice: each window's panel is another view on the one host. The entry and the toolbar button are there in
every window whether or not an agent is set up: with no agent in use, or with AI agents turned off, the entry shows a notice that
says so and links to where the person can change it; a private window with no agent allowed there says only that, since it is
allowed from a normal window.

| File | Job |
|---|---|
| `agent-page.ts` | Pure: which agent a window offers (`chosenAgent`), the state of the entry (`agentStateOf`: ready, off, unavailable, none) and the address of the panel page |
| `agent-notices.ts` | Pure: the sentence and the link of each notice the entry shows |
| `agent-modes.ts` | Starts the store of each agent's mode over the registry, forgets the entry of an agent that is removed, and reads each agent's mode for the report. No Electron import |
| `mode-choice.ts` | Pure over the seat's functions: what the frame offers (`modesFrame`: the four modes in `MODE_WORDS`, the current one, the loosest marked) and what a choice does (`choose`): a value that is none of the four changes nothing, Auto for an agent the person has not said yes to is put to them first (one question at a time per agent, shared by the windows that pick it), and only the yes turns it on. No Electron import |
| `auto-question.ts` | Pure: Auto's first question in the browser's words, Cancel first and answered by Escape, Turn on Auto guarded |
| `agent-work.ts` | Pure over its dependencies: ends everything an agent is doing, for Stop and for the switch turned off, and remembers how it last ended; at a quit it answers the agents' calls `closed` and nothing more |
| `agent-entry.ts` | The entry's id and title, which the chrome's state and the panel both name |
| `agent-panel.ts` | One panel per window: starts the host, creates the panel view, hands it to the side panel as a guest, ends it |
| `folder-export.ts` | Pure over an injected file system: plans the files a save as a folder would write (the workspace's own path and size rules, again) and writes them inside the folder, overwriting nothing and following no link |
| `folder-export-channel.ts` | What the built-in agent's panel may ask: to save its files as a folder. Answers the panel's main frame at its address only, plans before it asks the person for a folder, tallies the outcomes. No Electron import |
| `folder-export-disk.ts` | Node's file system behind that slice |
| `folder-exporter.ts` | The pieces on the real computer: the browser's folder picker and the rule a folder an app is handed is held to. Tied to Electron |
| `install-agent-panel.ts` | The shell installer: seats the switch from the `ai.agent` setting, wires the pieces together and, ahead of the quit's own handler, has the agents' calls answered `closed` |

**What other code uses.** `AGENT_ENTRY` (the picker's entry id, `ai:agent`) for the toolbar button and the shortcut; the `AgentFacts` the panel returns, which [`../diagnostics/agent-hook.ts`](../diagnostics/agent-hook.ts) hands
to the bug report: the switch, the declaration id of the agent in use, whether a panel is open, and how the agent's work
last ended.

**Stop and the switch end the same things, in the same order.** `agent-work.ts` answers every code call the agent's
principal has in flight `closed` at the router (streams included), closes its panels, and puts its host to sleep (the host's
session storage is kept, its process is not), then cancels once more for a call that was started while the host was ending.
The next open starts a new host, so the agent starts fresh. What the agent was shown and what the person wrote to it (`../agent-floor/reads.ts`) ends with it: a read of an address the agent was shown asks again after a Stop, and a question about an address it composed, open or waiting, closes with it.

**A quit ends the agents' calls first, and nothing else.** The installer's `before-quit` listener is prepended, so it runs before the
handler that holds the quit while the stores flush and the hosts are shut down. It answers the calls of every AI agent `closed`,
as a Stop does, and leaves their panels and hosts to leave with the browser. Without it the model's host would go first and fail the
agent's request with a fault of its own, which the built-in agent's page would keep as a task that failed; answered `closed`, the
page reads it as a stop, and a task it had no time to write is shown as stopped when the agent starts again. Any other caller's calls
end as they did.

**Tied to Electron, in `agent-panel.ts` and `folder-exporter.ts`.** `agent-panel.ts` imports `session` from `electron` to give the panel
view the host's session; `folder-exporter.ts` imports the app and the folder picker; `install-agent-panel.ts` is the shell installer
that builds them. `agent-page.ts`, `agent-notices.ts`, `agent-work.ts`, `agent-entry.ts`, `mode-choice.ts`, `auto-question.ts`, `folder-export.ts`,
`folder-export-channel.ts` and `folder-export-disk.ts` import nothing from `electron` and run under plain vitest.

**What it depends on.** [`../integration-host/`](../integration-host/) (the host pool, `createPanelView`, `hostPartition`),
[`../integrations/`](../integrations/) (the registry rows, the agent switch), [`../side-panel/`](../side-panel/) (the guest
slot), [`../agent-floor/`](../agent-floor/) (the mode store through `seat.ts`, the words in `modes.ts`), [`../shell/question/`](../shell/question/) (Auto's question), [`../diagnostics/agent-hook.ts`](../diagnostics/agent-hook.ts) (where it states the agent for the bug report),
[`../shell/`](../shell/) (the installer type, windows), [`../../loader/fetch/bundle.ts`](../../loader/fetch/bundle.ts) (the
panel page's path inside the bundle), [`../../packages/agent/integration/workspace/`](../../packages/agent/integration/workspace/) (its path, size and count rules, which a save as a folder applies again; not the agent's loop or its model), [`../../broker/policy/picker-blocklist.ts`](../../broker/policy/picker-blocklist.ts) (the folders a save is refused). The router's `cancelCallsOf` reaches it as a function the installer passes in. `dataDeleted` is how the built-in agent's "Delete its data" ([`../builtin-agent/delete-data.ts`](../builtin-agent/delete-data.ts)) tells each window on the entry that what the agent kept is gone.

**What it must never import.** The renderer, or the agent loop and the model of the agent: this folder shows and ends an
agent's page, and what the agent does inside it is the agent's own.

**Owner stream.** `shell`.

## Design notes

**One function decides whether an agent runs.** `runsHost(row, agentsOn)` in
[`../../integrations/registry-model.ts`](../../integrations/registry-model.ts) is read by the host spec, the host pool's
off-switch, the standards provider, the panel entry and this folder, so the setting off is the setting off everywhere.

**The panel is not a tab.** A tab would carry the page's chrome, history and permission questions into a page that has no
business with them. The panel is a view of the agent's host session, with the same seal as its hidden page (no network),
and the only way it reaches the agent is the BroadcastChannel both pages share.

**The frame is the browser's.** The agent's page is drawn below a strip the side panel's own page draws, so a panel cannot
pass for the browser's controls or hide Stop. Full view widens the same panel across the page area rather than opening
a second surface, so the frame is never left behind.

**The mode is chosen in the browser's frame, and decided in main.** The frame's page only names a mode: the side panel checks the name against the ones the shown frame offers
(`../side-panel/panel-requests.ts`), `mode-choice.ts` checks it is one of the four, and main asks Auto's first question itself, over the window the person picked it in, so
nothing the panel's page or the agent's says can skip it or word it. Every window's frame follows the seat's `onModeChange`, whichever window or press (the card that ends Plan
mode) made the change. Cancel, Escape, a window with no tab to hang the question from and a failed save all leave the mode as it was, and the question is asked again next time.

**Stop shows a notice, it does not close the panel.** The person who pressed Stop is looking at the panel; the notice says
the agent was stopped and offers to start it again, fresh.

**Only the built-in agent's panel can save a folder.** The panel of an installed agent is given no preload at all: an agent a site
offers keeps its files in its own storage, and writing to the person's computer is not a thing a third party's page asks the
browser for. The built-in agent's bundle is pinned at the build, so the page that asks is one the browser vouches for; and even it
cannot choose where: it hands over files, the browser asks the person for the folder, plans the files again as if the panel were not
to be trusted, and writes them only inside that folder.

**A save is planned, then asked for, then written, and each step can refuse.** The panel's press must still be fresh when the
bridge is called (the bridge reads that where the page's script cannot change it), the files must be ones the workspace could hold
(`planExport` applies its path, size and count rules), the folder must not be one an app could not be handed (the browser's own data,
the home folder, a system folder), no file may already exist, and no folder on the way may be a link. A write that fails part-way
removes what it wrote. The outcomes (saved, cancelled, refused, failed) are counted for a bug report and nothing else about the save is.

# `src/main/agent-panel/`: the AI agent in the side panel

**What lives here.** The AI agent in use is an entry of the side panel in every window. It is an installed agent, or the one that
comes with the browser ([`../builtin-agent/`](../builtin-agent/)), which the entry treats alike. Choosing it from the picker, the
toolbar button or the shortcut shows the agent's panel page, a page of the agent's own bundle, in a view in the agent's host
session beside the page, under a frame the browser draws (the agent's name and site, a full view, Stop). The built-in agent's
frame says it comes with Orivon where an installed agent's names its site. The agent's hidden
host is never started twice: each window's panel is another view on the one host. With no agent in use, or with AI agents turned
off, the entry shows a notice that says so and links to where the person can change it.

| File | Job |
|---|---|
| `agent-page.ts` | Pure: which agent a window offers (`chosenAgent`), the state of the entry (`agentStateOf`: ready, off, unavailable, none) and the address of the panel page |
| `agent-notices.ts` | Pure: the sentence and the link of each notice the entry shows |
| `agent-work.ts` | Pure over its dependencies: ends everything an agent is doing, for Stop and for the switch turned off, and remembers how it last ended |
| `agent-entry.ts` | Whether the entry is offered at all, for the picker, the toolbar button and the shortcut |
| `agent-panel.ts` | One panel per window: starts the host, creates the panel view, hands it to the side panel as a guest, ends it |
| `install-agent-panel.ts` | The shell installer: seats the switch from the `ai.agent` setting and wires the pieces together |

**What other code uses.** `AGENT_ENTRY` (the picker's entry id, `ai:agent`) and `onAgentOffered` for the toolbar button and
the shortcut; the `AgentFacts` the panel returns, which [`../diagnostics/agent-hook.ts`](../diagnostics/agent-hook.ts) hands
to the bug report: the switch, the declaration id of the agent in use, whether a panel is open, and how the agent's work
last ended.

**Stop and the switch end the same things, in the same order.** `agent-work.ts` answers every code call the agent's
principal has in flight `closed` at the router (streams included), closes its panels, and puts its host to sleep (the host's
session storage is kept, its process is not), then cancels once more for a call that was started while the host was ending.
The next open starts a new host, so the agent starts fresh.

**Tied to Electron, in `agent-panel.ts`.** It imports `session` from `electron` to give the panel view the host's session;
`install-agent-panel.ts` is the shell installer that builds it. `agent-page.ts`, `agent-notices.ts`, `agent-work.ts` and
`agent-entry.ts` import nothing from `electron` and run under plain vitest.

**What it depends on.** [`../integration-host/`](../integration-host/) (the host pool, `createPanelView`, `hostPartition`),
[`../integrations/`](../integrations/) (the registry rows, the agent switch), [`../side-panel/`](../side-panel/) (the guest
slot), [`../diagnostics/agent-hook.ts`](../diagnostics/agent-hook.ts) (where it states the agent for the bug report),
[`../shell/`](../shell/) (the installer type, windows), [`../../loader/fetch/bundle.ts`](../../loader/fetch/bundle.ts) (the
panel page's path inside the bundle). The router's `cancelCallsOf` reaches it as a function the installer passes in. `dataDeleted` is how the built-in agent's "Delete its data" ([`../builtin-agent/delete-data.ts`](../builtin-agent/delete-data.ts)) tells each window on the entry that what the agent kept is gone.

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

**Stop shows a notice, it does not close the panel.** The person who pressed Stop is looking at the panel; the notice says
the agent was stopped and offers to start it again, fresh.

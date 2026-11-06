// How a report reads the AI agent's state, without importing the agent's panel: src/main/agent-panel/ fills the reader once, when it
// starts. Before that, and in a unit test, the switch reads off and no agent is in use.
import type { AgentReading } from './diagnostics-facts.js'

const NONE: AgentReading = { switchOn: false, inUse: null, panelOpen: false, lastEnd: null }

let reader: () => AgentReading = () => NONE

export function setAgentReader (next: typeof reader): void {
  reader = next
}

let refresher: () => Promise<void> = async () => {}

/** What fills in the readings that take a moment to get (the built-in agent's session says how much it keeps), set once by the agent's panel. */
export function setAgentRefresh (next: typeof refresher): void {
  refresher = next
}

/** Brings the agent's reading up to date; it never rejects, so a report that cannot is still a report. */
export async function refreshAgentReading (): Promise<void> {
  try {
    await refresher()
  } catch { /* the reading keeps what it last held */ }
}

/** The agent's state as of now, for the `browser` block of a report. It never throws: a report that cannot read it is still a report. */
export function agentReading (): AgentReading {
  try {
    return reader()
  } catch {
    return NONE
  }
}

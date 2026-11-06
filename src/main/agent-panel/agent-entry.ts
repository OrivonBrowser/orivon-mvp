// The AI agent's entry in the side panel's picker, and whether the toolbar offers a way to it. Plain state with listeners, so the
// chrome's state and the panel's controller need not know each other. No Electron.

/** The id of the picker entry: the one `ai:` entry there is, since only one agent is in use. */
export const AGENT_ENTRY = 'ai:agent'

/** What the picker calls it: the agent's own name, which the site chose, is drawn only in the browser's frame. */
export const AGENT_TITLE = 'AI agent'

let offered = false
const listeners = new Set<() => void>()

/** Whether an agent is chosen, so the toolbar offers a way to its panel. False with none, and the entry alone is how to find the notice. */
export const agentOffered = (): boolean => offered

export function setAgentOffered (next: boolean): void {
  if (offered === next) return
  offered = next
  for (const listener of [...listeners]) listener()
}

/** Calls `listener` whenever `agentOffered` changes; returns the removal. */
export function onAgentOffered (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

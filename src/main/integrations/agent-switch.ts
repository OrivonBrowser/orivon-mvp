// The person's switch for AI agents (Settings > Integrations > AI agent): off until they turn it on. Every place that decides whether
// an agent runs asks `agentsOn`, and the subsystems that start before the settings are read ask it too, so the switch is seated once
// the settings exist and is off until then. No Electron.

let read: () => boolean = () => false
let write: (on: boolean) => void = () => {}
const listeners = new Set<(on: boolean) => void>()
const early = new Set<(on: boolean) => void>()

/** Seats where the switch is read and written. Until it is seated AI agents are off and cannot be turned on. */
export function seatAgentSwitch (source: { readonly get: () => boolean, readonly set: (on: boolean) => void }): void {
  read = source.get
  write = source.set
}

/** Turns AI agents on or off as the person's own switch does: the change reaches the listeners through `agentSwitchChanged`. */
export function setAgentsOn (on: boolean): void {
  write(on)
}

/** Whether the person has AI agents switched on now. */
export function agentsOn (): boolean {
  return read()
}

/**
 * Calls `listener` with the new state whenever the switch is turned on or off; returns the removal. A listener given `first` is
 * called before the others: the one that ends the agent's work must answer its calls before the host pool puts its host to sleep,
 * or the count of calls it cut off would be of what the host's leaving had already cut.
 */
export function onAgentSwitch (listener: (on: boolean) => void, when: 'first' | 'after' = 'after'): () => void {
  const set = when === 'first' ? early : listeners
  set.add(listener)
  return () => { set.delete(listener) }
}

/** The switch changed: the settings call this once per change. A listener that throws does not stop the others. */
export function agentSwitchChanged (): void {
  const on = read()
  for (const listener of [...early, ...listeners]) {
    try { listener(on) } catch (error) { console.error('[ai-agent] a listener of the AI agent switch failed:', error) }
  }
}

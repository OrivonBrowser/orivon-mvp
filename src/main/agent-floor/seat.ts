// Where the floors of an AI agent, the person's two questions and the mode of each agent are kept once they exist. The standards make the gate, the shell makes the
// questions, and Stop and the report reach the gate from other subsystems, so none of them names another. Until the shell seats the questions
// nothing can be asked, and the gate refuses every call that would need the person.
import type { Principal } from '../../broker/policy/principal.js'
import type { AgentCounts } from './counts.js'
import type { AgentAsks, AgentGate } from './gate.js'
import { DEFAULT_AGENT_MODE } from './modes.js'
import type { AgentMode, ModeOrigin } from './modes.js'
import type { ModeChange, ModeResult, AgentModeStore } from './mode-store.js'
import type { AgentReads } from './reads.js'

export interface AgentFloors {
  readonly gate: AgentGate
  readonly counts: AgentCounts
}

let floors: AgentFloors | undefined
let asks: AgentAsks | undefined
let reads: AgentReads | undefined

export function seatAgentFloors (next: AgentFloors | undefined): void {
  floors = next
}

/** The gate and the counts of this process's standards, or undefined before they are made. */
export const agentFloors = (): AgentFloors | undefined => floors

export function seatAgentAsks (next: AgentAsks | undefined): void {
  asks = next
}

/** The questions, or undefined while the shell has not seated them. */
export const agentAsks = (): AgentAsks | undefined => asks

/** What an AI agent has been shown and what it may read unasked, or undefined before the standards make it. */
export function seatAgentReads (next: AgentReads | undefined): void {
  reads = next
}

export const agentReads = (): AgentReads | undefined => reads

let modes: AgentModeStore | undefined
let unlisten: (() => void) | undefined
const modeListeners = new Set<(change: ModeChange) => void>()

/** Seats the store of the agents' modes. Until it is seated every agent is in Manual and a mode cannot be set. */
export function seatAgentModes (next: AgentModeStore | undefined): void {
  unlisten?.()
  modes = next
  unlisten = next?.onChange((change) => {
    for (const listener of [...modeListeners]) {
      try { listener(change) } catch (error) { console.error('[ai-agent] a listener of an agent mode failed:', error) }
    }
  })
}

export const agentModes = (): AgentModeStore | undefined => modes

/** The mode the person put the agent `principal` in; Manual for an agent with none, and while no store is seated. */
export const modeOf = (principal: Principal): AgentMode => modes?.modeOf(principal) ?? DEFAULT_AGENT_MODE

/**
 * Puts the AI agent `principal` in `mode`. Only main code calls it, for the person's own choice: a page and an agent have no way to. A change made from
 * `origin` is counted for the report; a call that names none (a test seam) is not a choice of the person's and counts nothing.
 */
export function setMode (principal: Principal, mode: unknown, origin?: ModeOrigin): ModeResult {
  const before = modeOf(principal)
  const result: ModeResult = modes?.setMode(principal, mode) ?? { ok: false, reason: 'unknown-agent' }
  if (origin !== undefined && result.ok && result.mode !== before) floors?.counts.modeChanged(origin)
  return result
}

/** Whether the person accepted Auto's first question for `principal`. */
export const autoAccepted = (principal: Principal): boolean => modes?.autoAccepted(principal) ?? false

/** Records the person's yes to Auto's first question for `principal`. */
export const acceptAuto = (principal: Principal): ModeResult => modes?.acceptAuto(principal) ?? { ok: false, reason: 'unknown-agent' }

/** Calls `listener` after the mode of any agent changes, with the mode now. Returns the removal. */
export function onModeChange (listener: (change: ModeChange) => void): () => void {
  modeListeners.add(listener)
  return () => { modeListeners.delete(listener) }
}

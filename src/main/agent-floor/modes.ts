// The four modes the person puts an AI agent in, and what each does to the questions the browser asks because the caller is an agent. Pure: the gate
// and the reads call these, and the shell draws the words from here. A mode is the person's choice, kept per agent; nothing the agent says sets it.
// It never removes a question every caller gets (the Account's and the payment's own sheets, a provider's own question, granting a group): those are
// outside this folder, and an agent call that reaches them is asked there whatever the mode.
import { AGENT_MODES } from '../../contracts/index.js'
import type { AgentMode } from '../../contracts/index.js'
import { callVerdict, staysHere } from '../../standards/agent-modes.js'
import type { CallVerdict } from '../../standards/agent-modes.js'

// The modes and the rule that says what each does to a call are shared with the built-in agent, which tells its model the same: contracts/ names the modes, standards/ holds the rule.
export { AGENT_MODES, callVerdict, staysHere }
export type { AgentMode, CallVerdict }

/** The mode of an agent the person never chose one for, and of every agent when no store of modes is seated. */
export const DEFAULT_AGENT_MODE: AgentMode = 'manual'

export const isAgentMode = (value: unknown): value is AgentMode => typeof value === 'string' && (AGENT_MODES as readonly string[]).includes(value)

/** A mode in the person's words: the name on the picker and one line saying what it changes. */
export interface ModeWords {
  readonly label: string
  readonly line: string
}

export const MODE_WORDS: Readonly<Record<AgentMode, ModeWords>> = Object.freeze({
  manual: { label: 'Manual', line: 'Asks before each change, and for a plan that changes something.' },
  edits: { label: 'Edit automatically', line: 'Changes that stay on this computer go ahead. Anything that leaves it still asks.' },
  plan: { label: 'Plan', line: 'Reads and plans only. Every change is refused until you approve its plan.' },
  auto: { label: 'Auto', line: 'Asks nothing of its own. Signing and paying still use your Account and payment sheets.' }
})

/**
 * Whether a declared plan is put to the person as a card, given what each of its steps gets in `mode`: Plan always (the card is how the plan ends), Auto
 * never, the others when a step still asks.
 */
export function planCardShown (mode: AgentMode, verdicts: readonly CallVerdict[]): boolean {
  if (mode === 'plan') return true
  if (mode === 'auto') return false
  return verdicts.includes('ask')
}

/** Whether a read of an address or a reference the model composed asks the person: in every mode but Auto. */
export const composedReadAsks = (mode: AgentMode): boolean => mode !== 'auto'

/** The mode shown as the loosest, which the picker marks and whose first choice for an agent is asked about. */
export const LOOSEST_AGENT_MODE: AgentMode = 'auto'

/** Where a change of an agent's mode came from, for the report: the person's choice in the panel's frame, or the press on the card that ends Plan mode. */
export const MODE_ORIGINS = ['frame', 'plan-card'] as const

export type ModeOrigin = typeof MODE_ORIGINS[number]

/** What a press on a Plan card's Go ahead moves the agent to. */
export type PlanExit = Extract<AgentMode, 'manual' | 'edits'>

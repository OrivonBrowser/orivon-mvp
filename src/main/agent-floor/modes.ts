// The four modes the person puts an AI agent in, and what each does to the questions the browser asks because the caller is an agent. Pure: the gate
// and the reads call these, and the shell draws the words from here. A mode is the person's choice, kept per agent; nothing the agent says sets it.
// No mode removes the Account's or the payment's own sheet, or granting a group: those are outside this folder and asked whatever the mode. Auto alone also
// answers the browser's other questions about an agent's call (`AUTO_ANSWERS`), through `answered-by-mode.ts`.
import { AGENT_MODES } from '../../contracts/index.js'
import type { AgentMode } from '../../contracts/index.js'
import { AUTO_ANSWERS, callVerdict, MODE_WORDS, staysHere } from '../../standards/agent-modes.js'
import type { AnsweredByMode, AutoAnswer, CallVerdict, ModeWords } from '../../standards/agent-modes.js'

// The modes, the rule that says what each does to a call and the words each is drawn with are shared with the built-in agent, which tells its model and its person the same: contracts/ names the modes, standards/ holds the rule and the words.
export { AGENT_MODES, AUTO_ANSWERS, callVerdict, MODE_WORDS, staysHere }
export type { AgentMode, AnsweredByMode, AutoAnswer, CallVerdict, ModeWords }

/** The mode of an agent the person never chose one for, and of every agent when no store of modes is seated. */
export const DEFAULT_AGENT_MODE: AgentMode = 'manual'

export const isAgentMode = (value: unknown): value is AgentMode => typeof value === 'string' && (AGENT_MODES as readonly string[]).includes(value)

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

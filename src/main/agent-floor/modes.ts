// The four modes the person puts an AI agent in, and what each does to the questions the browser asks because the caller is an agent. Pure: the gate
// and the reads call these, and the shell draws the words from here. A mode is the person's choice, kept per agent; nothing the agent says sets it.
// It never removes a question every caller gets (the Account's and the payment's own sheets, a provider's own question, granting a group): those are
// outside this folder, and an agent call that reaches them is asked there whatever the mode.
import type { AgentFloor } from '../../standards/floors.js'

export const AGENT_MODES = ['manual', 'edits', 'plan', 'auto'] as const

export type AgentMode = typeof AGENT_MODES[number]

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
 * What a call of an AI agent gets: `go` (no question), `ask` (the question the floor names: the plan card for a call outside the plan, and for a
 * `gate` floor the confirmation sheet) or `refuse` (denied at once, with no question and no place in the line).
 */
export type CallVerdict = 'go' | 'ask' | 'refuse'

/** The effects that change nothing outside this computer. Any other effect, and any a newer module adds, leaves it. */
const STAYS_HERE: readonly string[] = ['none', 'local']

/** Whether a function with this effect keeps what it does on this computer: Edit automatically lets such a call go. */
export const staysHere = (effect: string): boolean => STAYS_HERE.includes(effect)

/**
 * What a call of floor `floor` and effect `effect` gets in `mode`. A `free` call is the grant's alone, in every mode. In Auto an `own-sheet` call goes
 * past the agent floor and the Account's or the payment's own sheet, which every caller gets, still asks.
 */
export function callVerdict (mode: AgentMode, floor: AgentFloor, effect: string): CallVerdict {
  if (floor === 'free') return 'go'
  switch (mode) {
    case 'manual': return 'ask'
    case 'edits': return floor === 'gate' && staysHere(effect) ? 'go' : 'ask'
    case 'plan': return 'refuse'
    case 'auto': return 'go'
  }
}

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

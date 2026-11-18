// What each mode of an AI agent does to a call, as one table: the browser's gate reads it to answer a call, and the built-in agent reads it to tell its
// model what a call will ask in the mode it is in, so the words and the questions never disagree. Pure; the person's choice of mode, where it is kept
// and how it is drawn are `../main/agent-floor/`'s.
import type { AgentMode } from '../contracts/index.js'
import type { AgentFloor } from './floors.js'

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

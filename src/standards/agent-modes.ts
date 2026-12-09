// What each mode of an AI agent does to a call, as one table: the browser's gate reads it to answer a call, and the built-in agent reads it to tell its
// model what a call will ask in the mode it is in, so the words and the questions never disagree. The mode in the person's words (its name and the one
// line saying what it changes) is here too, for the picker and for the built-in agent's panel to say the same. Pure; the person's choice of mode, where it
// is kept and how it is drawn are `../main/agent-floor/`'s.
import type { AgentMode } from '../contracts/index.js'
import type { AgentFloor } from './floors.js'

/**
 * What a call of an AI agent gets: `go` (no question), `ask` (the question the floor names: the plan card for a call outside the plan, and for a
 * `gate` floor the confirmation sheet) or `refuse` (denied at once, with no question and no place in the line).
 */
export type CallVerdict = 'go' | 'ask' | 'refuse'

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

/** The effects that change nothing outside this computer. Any other effect, and any a newer module adds, leaves it. */
const STAYS_HERE: readonly string[] = ['none', 'local']

/** Whether a function with this effect keeps what it does on this computer: Edit automatically lets such a call go. */
export const staysHere = (effect: string): boolean => STAYS_HERE.includes(effect)

/**
 * The questions the browser asks about a call an AI agent makes, none of them the agent floor's own, that Auto answers in the person's place, each with the
 * fixed word the report counts it by: a read of a website, the two publish sheets, the sheet that points a Swarm feed at something not uploaded here, and the
 * check before publishing when it found something (Auto answers it by handing the findings back to the agent and publishing nothing), and the sheet the browser puts before a call of a function its standard marks `confirmEachCall`.
 */
export const AUTO_ANSWERS = ['website-read', 'ipfs-publish', 'swarm-publish', 'swarm-feed', 'scan-to-agent', 'confirmed-call'] as const

export type AutoAnswer = typeof AUTO_ANSWERS[number]

/** Whether the person's mode for `caller` answers `question` of its call instead of the person; the question's owner calls it only where it would draw the question. */
export type AnsweredByMode = (caller: string, question: AutoAnswer) => boolean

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

// How often the browser asked the person about an AI agent, and how it ended, by the section of the call: counts for the bug report and nothing
// else. Never an argument, a code, a function, a reason the agent gave or a word of a card. Beside them, what each mode answered itself with no
// question, by section.
import { SECTIONS, type Section } from '../../standards/floors.js'
import { AGENT_MODES, MODE_ORIGINS, type AgentMode, type ModeOrigin } from './modes.js'

export type AskKind = 'plan' | 'confirm'
export type AskOutcome = 'accepted' | 'declined' | 'closed'

/** What a mode answered with no question: the call or plan went on, or the call was refused. */
export type ModeOutcome = 'went' | 'refused'

/** `accepted` is Go ahead or Allow, `declined` is Not now or Reject, `closed` is every other end (Stop, a tab that left, a deadline). */
export type AskCounts = Readonly<Record<AskKind, Readonly<Record<AskOutcome, Readonly<Record<string, number>>>>>>

/** By mode, the sections of the calls and plans it answered itself: only the modes and the sections with a count above zero. */
export type ModeCounts = Readonly<Partial<Record<AgentMode, Readonly<Record<ModeOutcome, Readonly<Record<string, number>>>>>>>

/** How many times an agent's mode was changed, by where the change came from: only the origins with a count above zero. */
export type ModeChangeCounts = Readonly<Partial<Record<ModeOrigin, number>>>

export interface AgentCounts {
  note (kind: AskKind, outcome: AskOutcome, sections: readonly Section[]): void
  /** `mode` answered a call or a plan of these sections itself, asking nobody. */
  answered (mode: AgentMode, outcome: ModeOutcome, sections: readonly Section[]): void
  /** The person changed an agent's mode, from `origin`. */
  modeChanged (origin: ModeOrigin): void
  /** The counts above zero only. */
  reading (): AskCounts & { readonly byMode: ModeCounts, readonly modeChanges: ModeChangeCounts }
}

const OUTCOMES: readonly AskOutcome[] = ['accepted', 'declined', 'closed']
const MODE_OUTCOMES: readonly ModeOutcome[] = ['went', 'refused']

export function createAgentCounts (): AgentCounts {
  const held = new Map<string, number>()
  const bump = (key: string): void => { held.set(key, (held.get(key) ?? 0) + 1) }
  const bySection = (key: (section: Section) => string): Record<string, number> => Object.fromEntries(SECTIONS.flatMap((section) => {
    const count = held.get(key(section)) ?? 0
    return count > 0 ? [[section, count]] : []
  }))
  return {
    note (kind, outcome, sections) {
      for (const section of new Set(sections)) bump(`${kind}\n${outcome}\n${section}`)
    },
    answered (mode, outcome, sections) {
      for (const section of new Set(sections)) bump(`mode\n${mode}\n${outcome}\n${section}`)
    },
    modeChanged (origin) {
      bump(`change\n${origin}`)
    },
    reading () {
      const read = (kind: AskKind): Record<AskOutcome, Record<string, number>> => Object.fromEntries(OUTCOMES.map((outcome) => [outcome, bySection((section) => `${kind}\n${outcome}\n${section}`)])) as Record<AskOutcome, Record<string, number>>
      const byMode = Object.fromEntries(AGENT_MODES.flatMap((mode) => {
        const outcomes = Object.fromEntries(MODE_OUTCOMES.map((outcome) => [outcome, bySection((section) => `mode\n${mode}\n${outcome}\n${section}`)])) as Record<ModeOutcome, Record<string, number>>
        return Object.keys(outcomes.went).length + Object.keys(outcomes.refused).length > 0 ? [[mode, outcomes]] : []
      })) as ModeCounts
      const modeChanges = Object.fromEntries(MODE_ORIGINS.flatMap((origin) => {
        const count = held.get(`change\n${origin}`) ?? 0
        return count > 0 ? [[origin, count]] : []
      })) as ModeChangeCounts
      return { plan: read('plan'), confirm: read('confirm'), byMode, modeChanges }
    }
  }
}

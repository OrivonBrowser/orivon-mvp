// How often the browser asked the person about an AI agent, and how it ended, by the section of the call: counts for the bug report and nothing
// else. Never an argument, a code, a function, a reason the agent gave or a word of a card.
import { SECTIONS, type Section } from '../../standards/floors.js'

export type AskKind = 'plan' | 'confirm'
export type AskOutcome = 'accepted' | 'declined' | 'closed'

/** `accepted` is Go ahead or Allow, `declined` is Not now or Reject, `closed` is every other end (Stop, a tab that left, a deadline). */
export type AskCounts = Readonly<Record<AskKind, Readonly<Record<AskOutcome, Readonly<Record<string, number>>>>>>

export interface AgentCounts {
  note (kind: AskKind, outcome: AskOutcome, sections: readonly Section[]): void
  /** The counts above zero only. */
  reading (): AskCounts
}

const OUTCOMES: readonly AskOutcome[] = ['accepted', 'declined', 'closed']

export function createAgentCounts (): AgentCounts {
  const held = new Map<string, number>()
  return {
    note (kind, outcome, sections) {
      for (const section of new Set(sections)) held.set(`${kind}\n${outcome}\n${section}`, (held.get(`${kind}\n${outcome}\n${section}`) ?? 0) + 1)
    },
    reading () {
      const read = (kind: AskKind): Record<AskOutcome, Record<string, number>> => Object.fromEntries(OUTCOMES.map((outcome) => [outcome, Object.fromEntries(SECTIONS.flatMap((section) => {
        const count = held.get(`${kind}\n${outcome}\n${section}`) ?? 0
        return count > 0 ? [[section, count]] : []
      }))])) as Record<AskOutcome, Record<string, number>>
      return { plan: read('plan'), confirm: read('confirm') }
    }
  }
}

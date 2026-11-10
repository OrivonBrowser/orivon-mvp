// The question the person is asked when an AI agent reads an address it composed: who asks, who receives the address, and the address in full,
// never cut. The agent was not shown the address by the browser and it is not in the person's words, so it may carry what the agent has read.
import type { QuestionSpec } from '../shell/question/question-spec.js'
import type { ReadKind } from './reads.js'

/** The longest name of an agent the question repeats. */
const MAX_NAME = 80

/** Allow once is guarded against a stray press; Refuse, which is also what Escape and a closed question mean, is not. */
export const ALLOW_ONCE = 0
export const REFUSE = 1

const TITLES: Readonly<Record<ReadKind, string>> = {
  page: 'Read this address?',
  ipfs: 'Fetch this from IPFS?',
  swarm: 'Fetch this from Swarm?'
}

export interface Asker {
  readonly name: string
  readonly site?: string
}

export function composedReadQuestion (asker: Asker, kind: ReadKind, shown: string, target: string): QuestionSpec {
  const name = asker.name.trim() === '' ? 'An AI agent' : asker.name.trim().slice(0, MAX_NAME)
  const from = asker.site === undefined ? '' : ` from ${asker.site}`
  return {
    kind: 'consent',
    title: TITLES[kind],
    message: `${name}${from} wrote this address itself: it is not in your words, in a page it read or in an answer the browser gave it. Reading it sends all of it, in full below, to ${target}. Allow once reads this address only.`,
    detail: shown,
    buttons: ['Allow once', 'Refuse'],
    cancelId: REFUSE,
    guarded: [ALLOW_ONCE],
    risk: 'high'
  }
}

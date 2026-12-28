// The question the person is asked when an AI agent reads an address it composed: who asks, who receives the address, and the address in full,
// never cut. The browser did not show the agent the address, and cannot tell one the person typed to it from one its model wrote, which may carry what the agent has read.
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { askerWords, type Asker } from './asker-words.js'
import { NAME, PAGE, type ReadKind } from './read-calls.js'

/** Allow once is guarded against a stray press; Refuse, which is also what Escape and a closed question mean, is not. */
export const ALLOW_ONCE = 0
export const REFUSE = 1

/** What a read is called to a person: a name is looked up, and anything else is an address that is read. */
const WORDS = {
  address: { it: 'address', reads: 'read', reading: 'Reading it', only: 'reads this address only' },
  name: { it: 'name', reads: 'look up', reading: 'Looking it up', only: 'looks up this name only' }
} as const

export function composedReadQuestion (asker: Asker, kind: ReadKind, shown: string, target: string): QuestionSpec {
  const words = kind === NAME ? WORDS.name : WORDS.address
  return {
    kind: 'consent',
    title: kind === NAME ? 'Look up this name?' : kind === PAGE ? 'Read this address?' : `Fetch this from ${target}?`,
    message: `${askerWords(asker, 'An AI agent')} wants to ${words.reads} this ${words.it}. Orivon did not show it this ${words.it}, and cannot tell whether you typed it. If you did not, it may carry what the agent has read. ${words.reading} sends all of it, in full below, to ${target}. Allow once ${words.only}.`,
    detail: shown,
    buttons: ['Allow once', 'Refuse'],
    cancelId: REFUSE,
    guarded: [ALLOW_ONCE],
    risk: 'high'
  }
}

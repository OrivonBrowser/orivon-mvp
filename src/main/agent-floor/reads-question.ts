// The question the person is asked when an AI agent reads an address it composed: who asks, who receives the address, and the address in full,
// never cut. The browser did not show the agent the address, and cannot tell one the person typed to it from one its model wrote, which may carry what the agent has read.
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { askerWords, type Asker } from './asker-words.js'
import { PAGE, type ReadKind } from './read-calls.js'

/** Allow once is guarded against a stray press; Refuse, which is also what Escape and a closed question mean, is not. */
export const ALLOW_ONCE = 0
export const REFUSE = 1

export function composedReadQuestion (asker: Asker, kind: ReadKind, shown: string, target: string): QuestionSpec {
  return {
    kind: 'consent',
    title: kind === PAGE ? 'Read this address?' : `Fetch this from ${target}?`,
    message: `${askerWords(asker, 'An AI agent')} wants to read this address. Orivon did not show it this address, and cannot tell whether you typed it. If you did not, it may carry what the agent has read. Reading it sends all of it, in full below, to ${target}. Allow once reads this address only.`,
    detail: shown,
    buttons: ['Allow once', 'Refuse'],
    cancelId: REFUSE,
    guarded: [ALLOW_ONCE],
    risk: 'high'
  }
}

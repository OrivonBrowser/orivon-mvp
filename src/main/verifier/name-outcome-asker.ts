// Where the fronts ask the verifier host what a name answers (`../../protocols/name-outcome.ts`). Until the host's side registers its answer
// the question is refused, which a front words as "could not work out how to reach this name": a front never guesses `content` or
// `engine` for a name nobody judged. Electron-free: the host's side is wired in by whoever owns the verifier host.

import type { NameOutcome } from '../../protocols/name-outcome.js'

export type NameOutcomeAsker = (host: string) => Promise<NameOutcome>

const NOT_CONNECTED = 'the verifier host does not answer for names yet'

let asker: NameOutcomeAsker | undefined

/** Registers the verifier host's answer for every front; `undefined` takes it away. */
export function setNameOutcomeAsker (next: NameOutcomeAsker | undefined): void {
  asker = next
}

/** What the name chain answers for `host`: the registered answer, or a rejection while none is. */
export async function askNameOutcome (host: string): Promise<NameOutcome> {
  if (asker === undefined) throw new Error(NOT_CONNECTED)
  return await asker(host)
}

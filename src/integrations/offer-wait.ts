// The page's side of a door that says "not ready yet" (`host-offer-wire.ts`, `../main/integration-host/host-offer.ts`): ask again, with a pause that doubles up to a longest one, for
// as long as the page runs, and tell the caller when it starts and stops waiting. A page that starts a node on storage an earlier node is to be carried into asks through this, so
// that an offer that is coming is never taken for none. Nothing here knows what is carried or who carries it. The pause is given, so it runs under plain vitest.

/** What one ask answers while the browser cannot lend yet: every other answer ends the wait. */
export const OFFER_WAITING = 'waiting'

/** The first pause between two asks, doubled at each ask up to the longest. */
export const FIRST_ASK_MS = 500
export const LONGEST_ASK_MS = 15_000

export interface AskUntilAnswered<Answer extends string> {
  /** One look at the door: `OFFER_WAITING` for "not ready yet", anything else is the door's answer. */
  readonly ask: () => Promise<Answer>
  /** Resolves after `ms`. */
  readonly sleep: (ms: number) => Promise<void>
  /** `true` once, at the first look that is not answered; `false` once, when the wait ends for any reason. Never called when the first look is answered. */
  readonly waiting: (on: boolean) => void
}

/** The first answer of the door that is not `OFFER_WAITING`. A throw from `ask` or `sleep` ends the wait, and the caller is told it is over. */
export async function askUntilAnswered<Answer extends string> ({ ask, sleep, waiting }: AskUntilAnswered<Answer>): Promise<Exclude<Answer, typeof OFFER_WAITING>> {
  let pause = FIRST_ASK_MS
  let waited = false
  try {
    for (;;) {
      const answer = await ask()
      if (answer !== OFFER_WAITING) return answer as Exclude<Answer, typeof OFFER_WAITING>
      if (!waited) {
        waited = true
        waiting(true)
      }
      await sleep(pause)
      pause = Math.min(pause * 2, LONGEST_ASK_MS)
    }
  } finally {
    if (waited) waiting(false)
  }
}

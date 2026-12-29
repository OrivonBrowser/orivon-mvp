// The page's side of a door that says "not ready yet" (`host-offer-wire.ts`, `../main/integration-host/host-offer.ts`): ask again, with a pause that doubles up to a longest one, for
// as long as the page runs, and tell the caller when it starts and stops waiting. A page that starts a node on storage an earlier node is to be carried into asks through this, so
// that an offer that is coming is never taken for none. The same page starts its node only on an answer that leaves no earlier node owed (`nodeMayStart`): a carry that failed leaves
// it down, with the words the person reads (`carryFailedWords`), so a node never makes a key or an identity of its own while an earlier one is waiting to be carried in. An earlier node
// that cannot be waited for (the page's node has files of its own, or no secret store will seal the earlier key) is left `apart`, whole, in the profile, and the node starts. Nothing here
// knows what is carried or who carries it. The pause is given, so it runs under plain vitest.

/** What one ask answers while the browser cannot lend yet: every other answer ends the wait. */
export const OFFER_WAITING = 'waiting'

/** The first pause between two asks, doubled at each ask up to the longest. */
export const FIRST_ASK_MS = 500
export const LONGEST_ASK_MS = 15_000

/** How a carry ended, once the door answered: the earlier node is `imported`, there was `none`, it stays in the profile `apart` from the node that runs, or the carry `failed` and it is still owed. */
export type CarryEnd = 'none' | 'imported' | 'apart' | 'failed'

/** Why a carry failed, as a closed code a condition and a report may carry: never a path, a secret or a thrown message. */
export type CarryFailure = 'offer-unreadable' | 'copy-failed' | 'key-does-not-open' | 'browser-not-told' | 'carry-error' | `refused-${string}`

/** The failure of a door that answered "failed" (`host-offer-wire.ts`): the browser refused the earlier node, for `why`, a code the door made safe. */
export const refusedBy = (why: string): CarryFailure => `refused-${why}`

/** The words the person reads while the node stays down because the earlier node could not be carried. */
export const CARRY_FAILED_WORDS = 'The earlier node could not be carried'

/** `CARRY_FAILED_WORDS` with the reason, a closed code (never a path, a secret or a thrown message), cut where the browser cuts a condition's words. */
export const carryFailedWords = (why: string): string => `${CARRY_FAILED_WORDS}: ${why}`.slice(0, 80)

/** Whether the node may start on the page's storage once the carry ended so: whenever no earlier node is owed to it, so never after a failure. */
export const nodeMayStart = (end: CarryEnd): boolean => end !== 'failed'

/** The pauses between the tries of one copy: a program that holds a file for a moment (a scanner, a backup) at the first start after an update lets go within them, and the page tells the browser "no" only after the last. */
export const COPY_WAITS_MS: readonly number[] = [1_000, 2_000, 3_000, 4_000, 5_000, 10_000, 10_000, 10_000]

/** Runs `copy` until it succeeds, pausing between tries; the last failure is thrown. With no way to pause there is one try. */
export async function copyPatiently (copy: () => Promise<void>, sleep: ((ms: number) => Promise<void>) | undefined): Promise<void> {
  for (const wait of sleep === undefined ? [] : COPY_WAITS_MS) {
    try {
      await copy()
      return
    } catch {
      await sleep?.(wait)
    }
  }
  await copy()
}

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

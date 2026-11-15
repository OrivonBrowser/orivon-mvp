// The shell's own read of a name the verifier serves waits for the name's front to decide it. The run's own-read secret goes only to a name a front decided
// `content` (`loader/fetch/own-read.ts`), and the verifier hands a read without it to the shell whenever the shell serves that name: a read made before any
// page opened the name (an update look right after the browser started) would be answered with the copy the shell keeps, never with what the name leads
// to now. Electron-free over the gate it is handed.

import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { canBeDecided } from '../verifier/decision-gate.js'
import type { DecisionGate } from '../verifier/decision-gate.js'

/** Resolves once the front of `session` has decided the host of `url`, or has not within the gate's own bound; it never rejects. */
export type OwnReadDecider = (session: object, url: string) => Promise<void>

/**
 * A decider over `gate`, for the sessions `fronted` says a front files decisions for: the gate's wait is only for a session whose front can answer it, as the partition stamp's is.
 * A host counts as decided when the read may carry the secret, or when a front answered it with an address or for the engine, which the read then goes without.
 */
export function createOwnReadDecider (gate: Pick<DecisionGate, 'settle'>, fronted: (session: object) => boolean): OwnReadDecider {
  return async (session, url) => {
    if (!servedByVerifier(url)) return
    const host = new URL(url).hostname
    if (!canBeDecided(host) || !fronted(session)) return
    await gate.settle(session, host, () => BUILTIN_ADDRESSES.mayCarryOwnRead(host) || NAME_ROUTER.answeredByAThirdParty(host) ? true : undefined)
  }
}

let decider: OwnReadDecider | undefined

/** Called once at start by whoever runs the fronts. Absent, a read goes on without waiting. */
export function setOwnReadDecider (set: OwnReadDecider | undefined): void {
  decider = set
}

/** Before a read the shell makes of `url` in `session` is given its headers (`asOwnRead`). */
export async function decideBeforeOwnRead (session: object, url: string): Promise<void> {
  await decider?.(session, url)
}

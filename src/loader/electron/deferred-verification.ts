// The whole-tree verification of an app registered at a start, held back until the app is first asked for a byte
// (serve/verify.ts's `verifyOnFirstUse`), and what a failure of it leaves behind.
//
// A failure is found after the origin is registered and its grants hydrated, so the origin keeps a handler that denies every
// request for the rest of the run (serve/serve.ts), and the next start must not register it on the strength of its manifest alone:
// the mark `writeFullCheckMark` leaves makes that start verify the whole tree first (`registerServingFor`), as an install does, and
// an origin that still fails then is not served, so its next visit reinstalls it.

import type { BeforeFirstAnswer } from '../serve/serve.js'
import { verifyOnFirstUse } from '../serve/verify.js'
import { saveCheckRecord } from '../fetch/update-check.js'
import type { LoaderStorage } from '../cache/storage.js'
import type { PinRecord } from '../../broker/policy/pin.js'

/** The verification each origin registered at this start still owes, by origin; a later registration of the origin replaces it. */
const deferred = new Map<string, BeforeFirstAnswer>()

/**
 * `origin`'s verification, to be passed to its handler as `beforeFirstAnswer`. If it fails, the cached check record is forgotten
 * (a damaged cache must not wait out the update-check interval) and the next start is marked to verify in full; unless the origin
 * was registered again since, when its files are another pin's and say nothing about this one.
 */
export function deferTreeVerification (storage: LoaderStorage, origin: string, pin: PinRecord): BeforeFirstAnswer {
  const verify: BeforeFirstAnswer = verifyOnFirstUse(storage, origin, pin, async () => {
    if (deferred.get(origin) !== verify) return
    console.warn(`[loader] ${origin}'s files do not match its pin; it answers nothing for the rest of this run, and its next start checks them before serving it`)
    await saveCheckRecord(storage, origin, undefined)
    await storage.writeFullCheckMark(origin, true)
  })
  deferred.set(origin, verify)
  return verify
}

/** `origin` was registered again with its files verified: the verification it owed is gone with the handler that asked for it. */
export function forgetDeferredVerification (origin: string): void {
  deferred.delete(origin)
}

/** Clears `origin`'s mark, as a whole-tree verification that passed does. A mark left behind costs one more verification, never a wrong answer. */
export async function clearFullCheckMark (storage: LoaderStorage, origin: string): Promise<void> {
  try {
    await storage.writeFullCheckMark(origin, false)
  } catch (error) {
    console.error('[loader] could not clear the full-check mark of', origin, error)
  }
}

/**
 * Runs the verifications still owed, one app after another with the event loop free between them, so an app is mostly checked
 * before anyone opens it. An app a request already started verifying is waited for, not hashed twice.
 */
export async function verifyDeferredTrees (): Promise<void> {
  for (const [origin, verify] of [...deferred]) {
    if (deferred.get(origin) !== verify) continue
    await verify()
    await new Promise<void>((resolve) => { setImmediate(resolve) })
  }
}

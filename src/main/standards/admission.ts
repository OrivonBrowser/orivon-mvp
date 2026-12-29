// What a call does when `admit` refused it and the refusal may pass: it waits, once, for the providers of its code to be decided, or for a site's spent figure to be
// raised, and is admitted again with everything checked afresh. Any other refusal, and every other end of a wait, throws the refusal as it was.
import { fail } from '../../broker/errors.js'
import { armDeadline, type CallContext } from '../../standards/call-context.js'
import type { ProviderTable } from './router-types.js'
import { wordsFor } from './router-words.js'
import { admittedAfterAsking, type AskingOptions } from './use-metering.js'

/** The module code each refusal for "no provider answers this code" was made for, kept beside the error so the wait is only ever for what that call lacked. */
const lacking = new WeakMap<object, string>()

/** Marks `refusal`, the answer to a call no provider of `moduleCode` could take, as one the call may wait out (`createAdmission`). A code with providers that only a tunnel's website excludes has them decided already, so only a code with none at all is marked. */
export function lackingProvider<E extends object> (refusal: E, moduleCode: string): E {
  lacking.set(refusal, moduleCode)
  return refusal
}

/** How a wait for the providers ended: they were decided, the call's own time ran out, or its asker left. */
type Ended = 'settled' | 'deadline' | 'abandoned'

/** Waits for `settling`, the call's deadline or the end of interest, whichever comes first. A call with no deadline arms no timer. */
function endedAs (settling: Promise<void>, deadlineAt: number, now: () => number, abandoned: AbortSignal): Promise<Ended> {
  return new Promise<Ended>((resolve) => {
    const end = (how: Ended): void => {
      clearTimeout(timer)
      abandoned.removeEventListener('abort', onAbandoned)
      resolve(how)
    }
    const onAbandoned = (): void => { end('abandoned') }
    const timer = armDeadline(deadlineAt, now(), () => { end('deadline') })
    if (abandoned.aborted) end('abandoned')
    else abandoned.addEventListener('abort', onAbandoned, { once: true })
    const settled = (): void => { end('settled') }
    void settling.then(settled, settled)
  })
}

export interface AdmissionOptions extends AskingOptions {
  /** Where the providers still being decided are asked for (`ProviderTable.settling`). */
  readonly providers: Pick<ProviderTable, 'settling'>
  /** Where a wait that was made is said, for the report (Rule 19): a line that names a code and how the wait ended, never a site. Absent, none is said. */
  readonly say?: ((line: string) => void) | undefined
}

/**
 * What a call does once `admit` refused it (`again` admits it afresh): a refusal that may pass makes it wait, and it is admitted again with everything checked afresh. Two pass:
 *  - no provider answers the code while the providers of that code are still being decided (`ProviderTable.settling`): the call waits for that to end, or for its own
 *    deadline (`timeout`) or its asker's leaving (`closed`), whichever comes first, with no time of its own added. Only a page's call, the first of its chain, waits: the
 *    browser's own call and a call made inside another may be part of the work the providers are waiting for, so each is refused at once, as a call is when nothing is being decided;
 *  - a site's spent figure (`admittedAfterAsking`).
 * Any other refusal is thrown as it was. A call that is admitted at once never gets here, so its path has no wait and no tick added.
 */
export function createAdmission (how: AdmissionOptions): <T>(refusal: unknown, again: () => T, call: CallContext, abandoned: AbortSignal, internal: boolean) => Promise<T> {
  return async <T>(first: unknown, again: () => T, call: CallContext, abandoned: AbortSignal, internal: boolean): Promise<T> => {
    let refusal = first
    const code = typeof refusal === 'object' && refusal !== null ? lacking.get(refusal) : undefined
    const settling = code === undefined || internal || call.depth !== 1 ? undefined : how.providers.settling?.(code)
    if (settling !== undefined) {
      const began = how.now()
      const ended = await endedAs(settling, call.deadlineAt, how.now, abandoned)
      how.say?.(`[standards] a call of ${String(code)} found no provider while its providers were being decided, and waited ${String(how.now() - began)} ms: ${ended === 'settled' ? 'they were decided' : ended === 'deadline' ? 'its time ran out' : 'its asker left'}`)
      if (ended === 'deadline') throw fail('timeout', wordsFor('timeout'))
      try { return again() } catch (error) { refusal = error }
    }
    return await admittedAfterAsking(refusal, again, how, call, abandoned)
  }
}

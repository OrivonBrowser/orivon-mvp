// What the router does with a call of a function its group marks `confirmEachCall`, before any provider is asked: puts it to the person through the asker main installs and
// lets it go on only when it is let through. A group the core answers itself asks in the core's own answer, which this question is not drawn over, and the browser's own code is never asked
// (the router does not call this for it). With nothing to ask through, the call is refused: nothing marked goes through unasked.
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import type { CallContext } from '../../standards/call-context.js'
import type { ScanSource } from '../publish-scan/types.js'
import type { ConfirmedCall, StandardRegistryView } from '../../standards/registry.js'
import type { AskConfirmEachCall, ConfirmVerdict } from './router-types.js'
import { wordsFor } from './router-words.js'

/**
 * Nothing (at once, with no turn of the event loop spent) when the call is not one the person confirms (`marked` is what the registry says of it, null when it is not), else the question as a promise that ends when the call may go on and
 * rejects when it may not: `denied` for a No, a closed question or content the check held back, `unavailable` for content that could not be read, for an asker that fails and for
 * none installed, except that a function whose result says its refusals as verdicts (`ConfirmedCall.refusal`) is answered with the refusal as its value, which the promise then holds; the refusals of `wait` (the call's own time, its asker's leaving) as they are. `wait` waits for the person's answer for as long as the call has. A call that is
 * not marked is not delayed, and the router asks before it counts the call as asking anyone: the calls that outlive their page count on the order they run in. `refused` is told when the call ends here, for the meter to take the call back.
 */
export function confirmedCall (
  registry: Pick<StandardRegistryView, 'isCoreAnswered'>,
  ask: AskConfirmEachCall | undefined,
  marked: ConfirmedCall | null,
  code: string,
  fn: string,
  group: string,
  context: CallContext,
  wait: (work: Promise<unknown>, controller: AbortController) => Promise<unknown>,
  refused: () => void,
  reads?: ScanSource
): Promise<ConfirmAnswer | undefined> | undefined {
  if (marked === null || registry.isCoreAnswered(code, group)) return undefined
  if (ask === undefined) {
    refused()
    throw fail('unavailable', wordsFor('unavailable'))
  }
  return put(marked, ask, fn, context, wait, reads).then((answer) => {
    // A refusal answered as a verdict ends the call here, as an error would: the meter takes the call back.
    if (answer !== undefined) refused()
    return answer
  }, (error: unknown) => {
    refused()
    throw error
  })
}

/** The value a call of a function that says its refusals as verdicts ends with, in place of an error. */
export interface ConfirmAnswer {
  readonly answer: Readonly<Record<string, unknown>>
}

/** The value a call ends with when its refusal is answered as a verdict (so no provider is asked): the answer, held to the function's result; `unavailable` for one the result does not allow. */
export function answeredRefusal (registry: Pick<StandardRegistryView, 'checkResult'>, code: string, fn: string, refusal: ConfirmAnswer, proof: unknown): unknown {
  if (!registry.checkResult(code, fn, refusal.answer).ok) throw fail('unavailable', wordsFor('unavailable'))
  return proof === undefined ? refusal.answer : { value: refusal.answer, proven: false }
}

async function put (
  marked: ConfirmedCall,
  ask: AskConfirmEachCall,
  fn: string,
  context: CallContext,
  wait: (work: Promise<unknown>, controller: AbortController) => Promise<unknown>,
  reads: ScanSource | undefined
): Promise<ConfirmAnswer | undefined> {
  const controller = new AbortController()
  let verdict: ConfirmVerdict
  try {
    verdict = await wait((async () => await ask({ confirmed: marked, fn, caller: context.caller, ...(context.root === undefined ? {} : { root: context.root }), ...(context.onBehalfOf === undefined ? {} : { onBehalfOf: context.onBehalfOf }), ...(context.sender === undefined ? {} : { sender: context.sender }), ...(reads === undefined ? {} : { reads }), signal: controller.signal }))(), controller) as ConfirmVerdict
  } catch (error) {
    if (isOrivonErrorLike(error)) throw error
    throw fail('unavailable', wordsFor('unavailable'))
  }
  if (verdict === 'go') return undefined
  if (typeof verdict === 'object') return verdict
  const refusal = verdict === 'declined' ? 'denied' : 'unavailable'
  throw fail(refusal, wordsFor(refusal))
}

// What the router does with a call of a function its group marks `confirmEachCall`, before any provider is asked: puts it to the person through the asker main installs and
// lets it go on only when it is let through. A group the core answers itself asks in the core's own answer, which this question is not drawn over, and the browser's own code is never asked
// (the router does not call this for it). With nothing to ask through, the call is refused: nothing marked goes through unasked.
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import type { CallContext } from '../../standards/call-context.js'
import { effectiveRisk, RISK_FLOORS } from '../../standards/floors.js'
import type { GroupSpec } from '../../standards/module-format.js'
import { OFFICIAL_MODULE_SHA256 } from '../../standards/official/index.js'
import { hasOwnSheet } from '../../standards/own-sheet.js'
import { refusalIn } from '../../standards/registry.js'
import type { ConfirmedCall, StandardRegistryView } from '../../standards/registry.js'
import type { AskConfirmEachCall, CodeProvider, ConfirmVerdict } from './router-types.js'
import { wordsFor } from './router-words.js'

/**
 * Nothing (at once, with no turn of the event loop spent) when the call is not one the person confirms, else the question as a promise that ends when the call may go on and
 * rejects when it may not: `denied` for a No or a closed question, `unavailable` for an asker that fails and for
 * none installed, except that a function whose result says its refusals as verdicts (`ConfirmedCall.refusal`) is answered with the refusal as its value, which the promise then holds; the refusals of `wait` (the call's own time, its asker's leaving) as they are. `wait` waits for the person's answer for as long as the call has, which for a page's call is until its page leaves. A call that is
 * not marked is not delayed, and the router asks before it counts the call as asking anyone: the calls that outlive their page count on the order they run in. `refused` is told when the call ends here, for the meter to take the call back.
 */
export function confirmedCall (
  registry: Pick<StandardRegistryView, 'confirmFor' | 'isCoreAnswered' | 'needsConfirmation' | 'lookup'>,
  ask: AskConfirmEachCall | undefined,
  code: string,
  fn: string,
  args: readonly unknown[],
  group: string,
  answering: ReadonlyArray<Pick<CodeProvider, 'onlyReads'>>,
  context: CallContext,
  wait: (work: Promise<unknown>, controller: AbortController) => Promise<unknown>,
  refused: () => void
): Promise<ConfirmAnswer | undefined> | undefined {
  const marked = registry.confirmFor(code, fn, args) ?? floorQuestion(registry, code, fn, answering)
  if (marked === null || registry.isCoreAnswered(code, group)) return undefined
  if (ask === undefined) {
    refused()
    throw fail('unavailable', wordsFor('unavailable'))
  }
  return put(marked, ask, fn, context, wait).then((answer) => {
    // A refusal answered as a verdict ends the call here, as an error would: the meter takes the call back.
    if (answer !== undefined) refused()
    return answer
  }, (error: unknown) => {
    refused()
    throw error
  })
}

/**
 * The floor: what pays or reaches an Account is confirmed whatever its module says; the question put here where no sheet of the browser's own asks it. A function of an official standard that only
 * reaches an Account, in a section that does not pay or sign by itself, signs through the wallet, whose sheet is the confirmation. When every provider that could answer (`answering`) only reads, the
 * call can come to nothing but a refusal, so nothing is asked and the refusal is told at once.
 */
function floorQuestion (registry: Pick<StandardRegistryView, 'needsConfirmation' | 'lookup'>, code: string, fn: string, answering: ReadonlyArray<Pick<CodeProvider, 'onlyReads'>>): ConfirmedCall | null {
  if (!registry.needsConfirmation(code, fn) || answering.every((provider) => provider.onlyReads === true)) return null
  const module = registry.lookup(code)
  const spec = module?.functions[fn]
  if (module === null || spec === undefined || hasOwnSheet(module, spec.group)) return null
  const group = module.groups[spec.group] as GroupSpec
  if (!RISK_FLOORS[group.section].confirmEachCall && Object.hasOwn(OFFICIAL_MODULE_SHA256, module.code)) return null
  return { moduleCode: module.code, title: module.title, group: spec.group, words: group.words, learns: group.learns, privacy: group.privacy, risk: effectiveRisk(group.risk, group.section), address: undefined, floor: true, ...refusalIn(spec.result) }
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
  wait: (work: Promise<unknown>, controller: AbortController) => Promise<unknown>
): Promise<ConfirmAnswer | undefined> {
  const controller = new AbortController()
  let verdict: ConfirmVerdict
  try {
    verdict = await wait((async () => await ask({ confirmed: marked, fn, caller: context.caller, ...(context.root === undefined ? {} : { root: context.root }), ...(context.onBehalfOf === undefined ? {} : { onBehalfOf: context.onBehalfOf }), ...(context.sender === undefined ? {} : { sender: context.sender }), signal: controller.signal }))(), controller) as ConfirmVerdict
  } catch (error) {
    if (isOrivonErrorLike(error)) throw error
    throw fail('unavailable', wordsFor('unavailable'))
  }
  if (verdict === 'go') return undefined
  if (typeof verdict === 'object') return verdict
  throw fail('denied', wordsFor('denied'))
}

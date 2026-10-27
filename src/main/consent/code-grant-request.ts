// The asker `orivon.use` puts its question through (`ctx.askCodeGrant`): one question per site at a time, however
// many tabs ask; a question that waited its turn is looked at again before it is shown, because an Allow or a Not now in
// another tab may have answered it; and a question ends when the page that asked leaves or stops waiting. What is shown,
// and how the answer is read, is `./code-grant-prompt.ts`; what is recorded, and when, is the broker's (`dispatch/use.ts`).
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import type { CodeGrantAnswer, CodeGrantAsker, CodeGrantCaller, CodeGrantPlan } from '../../broker/use-contracts.js'
import type { CallerWatch } from './ask-caller.js'
import { withOriginTurn } from './request-grant.js'
import type { PendingGrantPrompts } from './request-grant.js'

/** Puts a plan to the person. Resolves what they answered; rejects `closed` when they gave none (Escape, a closed tab, a page that left). */
export type CodeGrantShow = (origin: string, plan: CodeGrantPlan, caller: CodeGrantCaller, signal: AbortSignal) => Promise<CodeGrantAnswer>

export interface CodeGrantAskerDeps {
  /** `broker.use.plan`, read live. */
  readonly plan: (origin: string, codes: readonly string[], groups: readonly string[]) => CodeGrantPlan
  readonly show: CodeGrantShow
  /** Ends when the tab's page is replaced or the tab closes (`./ask-caller.ts`). Absent, a page never leaves. */
  readonly watch?: ((caller: CodeGrantCaller) => CallerWatch) | undefined
  /** One map for the whole running app, so two tabs of one site share a queue. */
  readonly turns?: PendingGrantPrompts
}

/** What a question answers when its turn comes and nothing is left to ask: nothing is granted, nothing is declined, and no question is shown. */
const NOTHING_LEFT: CodeGrantAnswer = { decision: 'this-time', groups: [] }

/** The group ids the page was offered, across its codes. Re-planning with exactly these asks for nothing the page did not ask for. */
const offeredGroups = (plan: CodeGrantPlan): readonly string[] => [...new Set(plan.codes.flatMap((entry) => entry.groups.map((group) => group.id)))]

export function createCodeGrantAsker ({ plan, show, watch, turns = new Map() }: CodeGrantAskerDeps): CodeGrantAsker {
  return async (origin, asked, caller, abandoned) => {
    const left = watch?.(caller)
    const stop = left === undefined ? abandoned : AbortSignal.any([abandoned, left.signal])
    try {
      return await withOriginTurn(origin, turns, async () => {
        // The turn came: the answer may have been given meanwhile, by another tab, and the page may have gone.
        stop.throwIfAborted()
        const current = plan(origin, asked.codes.map((entry) => entry.code), offeredGroups(asked))
        if (!current.unasked) return NOTHING_LEFT
        return await show(origin, current, caller, stop)
      }, stop)
    } catch (error) {
      if (stop.aborted) throw fail('closed', 'the question was withdrawn')
      throw isOrivonErrorLike(error) ? error : fail('unavailable', 'the question was not answered')
    } finally {
      left?.dispose()
    }
  }
}

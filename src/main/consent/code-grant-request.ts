// The asker `orivon.use` puts its question through (`ctx.askCodeGrant`): one question per site at a time, however
// many tabs ask; a question that waited its turn is looked at again before it is shown, because an Allow or a Not now in
// another tab may have answered it; and a question ends when the page that asked leaves or stops waiting. It is drawn in the
// tab of the page that asked, and for a page nobody sees, in the site's own tab (`./hidden-page-caller.ts`). What is shown,
// and how the answer is read, is `./code-grant-prompt.ts`; what is recorded, and when, is the broker's (`dispatch/use.ts`).
// After an answer that allowed something, a hook is run once the answer has been returned, never before and never awaited.
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import type { CodeGrantAnswer, CodeGrantAsker, CodeGrantCaller, CodeGrantPlan } from '../../broker/use-contracts.js'
import type { CallerWatch } from './ask-caller.js'
import { withOriginTurn } from './request-grant.js'
import type { PendingGrantPrompts } from './request-grant.js'

/** Puts a plan to the person. Resolves what they answered; rejects `closed` when they gave none (Escape, a closed tab, a page that left). */
export type CodeGrantShow = (origin: string, plan: CodeGrantPlan, caller: CodeGrantCaller, signal: AbortSignal) => Promise<CodeGrantAnswer>

/** Told which codes an answer allowed, after the page has its answer. A failure of its own is not the page's. */
export type AfterAllow = (origin: string, codes: readonly string[], caller: CodeGrantCaller) => void | Promise<void>

export interface CodeGrantAskerDeps {
  /** `broker.use.plan`, read live. */
  readonly plan: (origin: string, codes: readonly string[], groups: readonly string[]) => CodeGrantPlan
  readonly show: CodeGrantShow
  /** Ends when the tab's page is replaced or the tab closes (`./ask-caller.ts`). Absent, a page never leaves. */
  readonly watch?: ((caller: CodeGrantCaller) => CallerWatch) | undefined
  /** The caller the question is drawn for and watches (`./hidden-page-caller.ts`): the caller itself, the site's own tab for a page nobody sees, or undefined when the site has no tab, which refuses the question. Absent, the caller is used as given. */
  readonly inTab?: ((origin: string, caller: CodeGrantCaller) => CodeGrantCaller | undefined) | undefined
  /** One map for the whole running app, so two tabs of one site share a queue. */
  readonly turns?: PendingGrantPrompts
  /** Run for the codes an answer left a group on for (`./missing-provider-sheet.ts`). */
  readonly afterAllow?: AfterAllow | undefined
  /** Whether the site's page was loaded from a source Orivon checked, as of the question: recorded with what the person allows, so a source nothing can check later is asked about the broad ones again. `caller` is the tab the question is drawn in, whose document is the page asked about. Absent or undefined: nothing is recorded. */
  readonly loadedUnder?: ((origin: string, caller: CodeGrantCaller) => Promise<GivenUnder | undefined>) | undefined
  /** Runs `run` after everything already queued, so the reply to the page is on its way first. */
  readonly defer?: ((run: () => void) => void) | undefined
}

/** What a question answers when its turn comes and nothing is left to ask: nothing is granted, nothing is declined, and no question is shown. */
const NOTHING_LEFT: CodeGrantAnswer = { decision: 'this-time', groups: [] }

/** The group ids the page was offered, across its codes. Re-planning with exactly these asks for nothing the page did not ask for. */
const offeredGroups = (plan: CodeGrantPlan): readonly string[] => [...new Set(plan.codes.flatMap((entry) => entry.groups.map((group) => group.id)))]

/** The codes an answer allowed at least one group of. */
const allowedCodes = (answer: CodeGrantAnswer): readonly string[] =>
  answer.decision === 'not-now' ? [] : answer.groups.filter((entry) => entry.groups.length > 0).map((entry) => entry.code)

const afterThisTurn = (run: () => void): void => { setTimeout(run, 0) }

export function createCodeGrantAsker ({ plan, show, watch, inTab, turns = new Map(), afterAllow, loadedUnder, defer = afterThisTurn }: CodeGrantAskerDeps): CodeGrantAsker {
  return async (origin, asked, requester, abandoned) => {
    const caller = inTab === undefined ? requester : inTab(origin, requester)
    if (caller === undefined) throw fail('closed', 'no tab of this site is open to ask in')
    const left = watch?.(caller)
    // The dispatcher records the answer only while the asking page is still there, so a hidden page that dies ends the question too.
    const host = caller === requester ? undefined : watch?.(requester)
    const stop = AbortSignal.any([abandoned, ...(left === undefined ? [] : [left.signal]), ...(host === undefined ? [] : [host.signal])])
    try {
      const answer = await withOriginTurn(origin, turns, async () => {
        // The turn came: the answer may have been given meanwhile, by another tab, and the page may have gone.
        stop.throwIfAborted()
        const current = plan(origin, asked.codes.map((entry) => entry.code), offeredGroups(asked))
        if (!current.unasked) return NOTHING_LEFT
        const under = await loadedUnder?.(origin, caller).catch(() => undefined)
        const given = await show(origin, current, caller, stop)
        return under === undefined ? given : { ...given, givenUnder: under }
      }, stop)
      const allowed = allowedCodes(answer)
      if (afterAllow !== undefined && allowed.length > 0) {
        defer(() => { void (async () => { await afterAllow(origin, allowed, caller) })().catch((error: unknown) => { console.error('[consent] after an allow:', error) }) })
      }
      return answer
    } catch (error) {
      if (stop.aborted) throw fail('closed', 'the question was withdrawn')
      throw isOrivonErrorLike(error) ? error : fail('unavailable', 'the question was not answered')
    } finally {
      left?.dispose()
      host?.dispose()
    }
  }
}

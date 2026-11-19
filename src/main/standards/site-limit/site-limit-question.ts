// What becomes of a site's metered call that was refused for a daily limit the site has spent: the question put to the person, one for every call of the
// same site and group, and what each answer does. The router waits on `ask`; this is the whole of the decision, with the tab, the question panel and the
// Settings setters handed in, so a unit test drives it with hand-written ones.
//
// Keeping the limit, or an Escape, which answers the same: the calls that waited are refused as they always were, and the site is not asked again that day
// unless its limit changes, so a site that goes on calling is refused at once. A closed tab, a new page in it or the calls going away answer nothing: the
// calls are refused the same way and the next one asks again. A raise goes through the setter Settings uses and the calls go on.
import { isDailyBudget } from '../../../broker/grants/code-grant-storage.js'
import type { BudgetChange, ThroughChange } from '../budget-rows.js'
import { SITE_LIMIT_COUNTS, type SiteLimitCounts } from '../../diagnostics/site-limit-hook.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { AskSpentSite, SpentSiteAsk } from '../router-types.js'
import { KEEP_LIMIT, LIMIT_ROW, RAISE_LIMIT, canRaise, floorOf, siteLimitQuestion, type MeteredWords } from './site-limit-words.js'

/** What the question's panel is drawn with: its tab, and what the panel tells main while it is open. */
export interface QuestionHooks {
  /** Called when the panel reports the question drawn. */
  readonly shown: () => void
  /** The person pressed the link to Settings; the question stays open. */
  readonly link: () => void
}

export interface SiteLimitDeps {
  /**
   * Draws `spec` over the tab `sender` and resolves with the answer, with `signal` ending it as a cancel. Resolves undefined when that tab is gone, or went to
   * another page or was closed while the question was open: nothing was answered.
   */
  readonly ask: (sender: number, spec: QuestionSpec, signal: AbortSignal, hooks: QuestionHooks) => Promise<QuestionResult | undefined>
  /** The setters the Settings page uses: a site's own limit (`budgetSettings.set`) and its figure through an integration (`throughSettings.set`). */
  readonly changeOwn: (site: string, change: BudgetChange) => boolean
  readonly changeThrough: (site: string, change: ThroughChange) => boolean
  /** The words the module gives the metered group, or undefined for one it no longer describes. */
  readonly metered: (code: string, group: string) => MeteredWords | undefined
  /** Whether the site is a registered Web3site; an ordinary website holding the grant is drawn in the warning style where one applies. */
  readonly isWeb3site: (site: string) => boolean
  /** The name an integration is installed under, for a figure held through it. */
  readonly integrationNamed: (principal: string) => string | undefined
  /** Opens Settings, section Web3sites, in the window the tab `sender` is in. */
  readonly openSettings: (sender: number) => void
  readonly now: () => number
}

export interface SiteLimitQuestions {
  readonly ask: AskSpentSite
  /** What became of the questions so far, for `orivon://report`. */
  readonly counts: () => SiteLimitCounts
}

/** The question for one site's group, open while some call waits on it. */
interface Open {
  readonly ending: AbortController
  waiting: number
  raised: Promise<boolean>
}

const dayOf = (at: number): string => {
  const date = new Date(at)
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1)}-${String(date.getDate())}`
}

export function createSiteLimitQuestions (deps: SiteLimitDeps): SiteLimitQuestions {
  const counted: Record<string, number> = Object.fromEntries(SITE_LIMIT_COUNTS.map((count) => [count, 0]))
  const count = (name: (typeof SITE_LIMIT_COUNTS)[number]): void => { counted[name] = (counted[name] ?? 0) + 1 }
  const open = new Map<string, Open>()
  /** The limit each site's group stood at when the person kept it, and the day: asking again waits for the next day or for another limit. */
  const kept = new Map<string, { readonly day: string, readonly budget: number }>()

  const keyOf = ({ spent }: SpentSiteAsk): string => `${spent.kind}\n${spent.site}\n${spent.code}\n${spent.group}`

  function keep (key: string, budget: number): void {
    const today = dayOf(deps.now())
    for (const [other, row] of kept) if (row.day !== today) kept.delete(other)
    kept.set(key, { day: today, budget })
  }

  /** Applies the number through the setter Settings uses. Whether it was taken. */
  function apply ({ spent }: SpentSiteAsk, dailyBudget: number): boolean {
    try {
      const change = { code: spent.code, group: spent.group, dailyBudget }
      return spent.kind === 'own' ? deps.changeOwn(spent.site, change) : deps.changeThrough(spent.site, change)
    } catch (error) {
      console.error('[site-limit] a raised limit could not be applied:', error)
      return false
    }
  }

  /** The question, until the person answers it or no call waits on it any more. True when the limit was raised. */
  async function put (request: SpentSiteAsk, key: string, ending: AbortController): Promise<boolean> {
    const { spent, caller, sender } = request
    const metered = deps.metered(spent.code, spent.group)
    if (metered === undefined) return false
    const integration = spent.kind === 'through' ? deps.integrationNamed(caller) : undefined
    const spec = siteLimitQuestion({ spent, metered, site: spent.site, integration, website: !deps.isWeb3site(spent.site) })
    let drawn = false
    const result = await deps.ask(sender, spec, ending.signal, {
      shown: () => { if (!drawn) { drawn = true; count('shown') } },
      link: () => { count('settings'); deps.openSettings(sender) }
    })
    // No call waits on it any more, or its tab was closed or went to another page: the person answered nothing, so nothing is remembered and the next
    // call of the site asks again.
    if (result === undefined || ending.signal.aborted) {
      if (drawn) count('closed')
      return false
    }
    if (result.clicked !== true) {
      // Escape, which answers Keep the limit. A question that never reached the screen ended the same way, and the person saw nothing to answer.
      if (!drawn) return false
      count('kept')
      keep(key, spent.budget)
      return false
    }
    if (result.response === KEEP_LIMIT) {
      count('kept')
      keep(key, spent.budget)
      return false
    }
    if (result.response !== RAISE_LIMIT) {
      count('closed')
      return false
    }
    const typed = result.amounts?.[LIMIT_ROW]
    if (!isDailyBudget(typed) || typed <= floorOf(spent) || !apply(request, typed)) {
      count('notApplied')
      keep(key, spent.budget)
      return false
    }
    count('raised')
    kept.delete(key)
    return true
  }

  async function ask (request: SpentSiteAsk): Promise<boolean> {
    const { spent, signal } = request
    const key = keyOf(request)
    const earlier = kept.get(key)
    if (!canRaise(spent) || signal.aborted || (earlier?.day === dayOf(deps.now()) && earlier.budget === spent.budget)) return false
    let held = open.get(key)
    if (held === undefined || held.ending.signal.aborted) {
      const made: Open = { ending: new AbortController(), waiting: 0, raised: Promise.resolve(false) }
      open.set(key, made)
      made.raised = put(request, key, made.ending).catch((error: unknown) => {
        console.error('[site-limit] the question could not be put:', error)
        return false
      }).finally(() => { if (open.get(key) === made) open.delete(key) })
      held = made
    }
    const waiting = held
    waiting.waiting += 1
    let leave: () => void = () => {}
    const left = new Promise<false>((resolve) => {
      leave = () => { resolve(false) }
      signal.addEventListener('abort', leave, { once: true })
    })
    try {
      const raised = await Promise.race([waiting.raised, left])
      if (raised) count('wentOn')
      return raised
    } finally {
      signal.removeEventListener('abort', leave)
      waiting.waiting -= 1
      // The last call that waited is gone: the question is no longer owed an answer.
      if (waiting.waiting === 0) waiting.ending.abort()
    }
  }

  return { ask, counts: () => ({ ...counted }) as SiteLimitCounts }
}

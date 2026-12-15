// The real CodeGrantShow (./code-grant-request.ts): "may this site use these standards?", asked in the panel of the tab whose
// page asked, one switch per code and group, all on to start with. The words are ./code-grant-words.ts's; this file draws
// the asker's score beside the origin, holds the tab's page where it is while the question is open, and reads the answer.
// Only a pressed button answers: Escape, a closed tab, an abort and the toolbar wait all leave the question unanswered
// (`closed`), and nothing is recorded for them.
//
// A question whose every row is a wallet code may be answered without being drawn, when the site rates Level 4 and the person has
// not switched it off (`../../wallet/policy/connect-policy.ts`). One row of anything else, a network or a store of files, puts the
// whole question to the person: an answer names every row it grants.
import { fail } from '../../broker/errors.js'
import type { DailyBudget, ThroughBudget } from '../../broker/grants/code-grant-storage.js'
import { mayDefine } from '../../broker/policy/standard-code.js'
import type { CodeGrantAnswer } from '../../broker/use-contracts.js'
import { isWalletConnectCode } from '../../wallet/policy/connect-policy.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import type { ConnectOffer, WalletConnect } from '../wallet/wallet-connect.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { ALLOW_ON_THIS_SITE, NOT_NOW, ONLY_THIS_TIME, codeGrantQuestion, describeCodeGrant } from './code-grant-words.js'
import type { CodeGrantRow, FactsOf } from './code-grant-words.js'
import { pairsOf } from './code-row-pairs.js'
import { followOffer } from './code-grant-follow.js'
import { budgetOf, throughFigureOf } from './daily-budget.js'
import type { CodeGrantShow } from './code-grant-request.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import type { SofteningLookup } from './score-softening.js'

/** Never softens and draws no badge: what an unwired prompt does. */
const NO_SOFTENING: SofteningLookup = async () => ({ level: undefined, badge: undefined })

export interface CodeGrantPromptDeps {
  /** The asker's score and whether it softens its high rows (`./score-softening.ts`), waited for at most the lookup's own limit. */
  readonly softeningFor?: SofteningLookup
  /** The enabled extensions whose host access reaches the site, named in the question (`./grant-prompt-extensions.ts`). */
  readonly extensionsOnSite?: (origin: string) => Promise<readonly string[]>
  /** Asks the score providers to rate the connection of the first provider of each code, never awaited: the facts are read as they stand, and a rating that settles later is drawn by the next question (`./code-grant-facts.ts`). */
  readonly refreshConnections?: (codes: readonly string[]) => Promise<void>
  readonly factsOf: FactsOf
  /** True when the origin is a registered Web3site. Absent, every asker is an ordinary website, and a question for a group a website is warned about carries the warning (`./website-warning.ts`). */
  readonly isWeb3site?: (origin: string) => boolean
  /** The wallet's part of a question about a wallet code. Absent, the question is the plain one and nothing is answered unasked. */
  readonly wallet?: WalletConnect | undefined
}

/**
 * The groups each code is answered for, from the rows and the ids of the ones left on, with the daily budget the panel settled for each metered
 * one, and the figure for what a site may use of a metered group through the integration that answers a row (`amounts`, by the row's id). A number that
 * is no budget throws, so the answer is refused whole and nothing is recorded.
 */
function groupsOf (rows: readonly CodeGrantRow[], on: (index: number) => boolean, amounts?: Readonly<Record<string, number | null>>): CodeGrantAnswer['groups'] {
  const groups = new Map<string, { left: string[], budgets: Record<string, DailyBudget>, through: Record<string, ThroughBudget> }>()
  rows.forEach((row, index) => {
    if (!on(index)) return
    // A row that stands for several groups answers each of them the same way. A row with a number of its own stands for one, so the number is that group's.
    for (const { code, group } of pairsOf(row)) {
      if (group === undefined) continue
      const held = groups.get(code) ?? { left: [], budgets: {}, through: {} }
      held.left.push(group)
      const budget = row.budgeted === true ? budgetOf(amounts, `r${String(index)}`) : undefined
      if (budget !== undefined) held.budgets[group] = budget
      const figure = row.through === undefined ? undefined : throughFigureOf(amounts, `r${String(index)}`)
      if (row.through !== undefined && figure !== undefined) held.through[group] = { ...row.through, dailyBudget: figure }
      groups.set(code, held)
    }
  })
  return [...groups].map(([code, { left, budgets, through }]) => ({ code, groups: left, ...(Object.keys(budgets).length === 0 ? {} : { budgets }), ...(Object.keys(through).length === 0 ? {} : { through }) }))
}

export function createCodeGrantPrompt ({ softeningFor = NO_SOFTENING, extensionsOnSite = async () => [], refreshConnections = async () => {}, factsOf, isWeb3site = () => false, wallet }: CodeGrantPromptDeps): CodeGrantShow {
  return async (origin, plan, caller, signal) => {
    // Not awaited: a question that waited on the providers would open later for a code an installed integration provides, and the page could read that from its own blur time before any answer.
    const codes = plan.codes.map((entry) => entry.code)
    void (async () => { await refreshConnections(codes) })().catch(() => {})
    const [names, softening] = await Promise.all([extensionsOnSite(origin), softeningFor(origin, true)])
    // The page may have left, or stopped waiting, while the score and the extensions were read: never show a question for a page the person no longer sees.
    if (signal.aborted || !caller.stillOn(origin)) throw fail('closed', 'the page that asked has left')

    const display = formatOriginForDisplay(origin)
    const content = describeCodeGrant(display, plan, factsOf, { enabled: true, firstPriorityLevel4: softening.level === 4, anyWarning: (softening.warnings ?? []).length > 0 }, 'site', (code) => mayDefine(code, { official: false, host: origin }) && factsOf(code) === undefined)
    if (content.rows.length === 0) return { decision: 'this-time', groups: [] }
    // A wallet that cannot say what it would give is no wallet for this question: the plain one is asked.
    const asked = content.rows.flatMap(pairsOf)
    const walletOffer = async (): Promise<ConnectOffer | undefined> => wallet === undefined ? undefined : await withinOffer(wallet.offer(origin, display, asked, { unlock: softening.unlock === true, autoConnectOn: softening.autoConnect === true }), signal)
    let offer = await walletOffer()
    if (signal.aborted || !caller.stillOn(origin)) throw fail('closed', 'the page that asked has left')
    // Read here, not through the offer: an offer that is slow, fails or has nothing to say must not turn into a grant that is kept for a site whose switch-offs are not known.
    const thisTimeOnly = wallet !== undefined && asked.some((row) => isWalletConnectCode(row.code)) && wallet.marksUnknown(origin)
    const silently = async (from: ConnectOffer): Promise<CodeGrantAnswer> => {
      // Kept before the answer is returned: a page given the grant before its address choice is kept could read the wrong one.
      const groups = groupsOf(content.rows, () => true)
      await settled(() => from.settle('level-4', { codes: [...new Set(asked.map((row) => row.code))], separate: false, decision: 'remembered', groups }))
      return { decision: 'remembered', groups }
    }
    if (offer?.silent === true && !thisTimeOnly) return await silently(offer)
    // A question about a wallet code is drawn with every Account that can answer it: an installed Account whose first list is being read for the first time is waited for (one whose first read failed is not), and the wallet is asked for its offer again once the list is in. One that has not answered by then is left out and joins the open question (`./code-grant-follow.ts`).
    const coming = asked.some((row) => isWalletConnectCode(row.code)) ? wallet?.firstListsEnd?.() : undefined
    if (coming !== undefined) {
      const ended = await within(coming, ACCOUNT_LISTS_WAIT_MS, signal)
      if (signal.aborted || !caller.stillOn(origin)) throw fail('closed', 'the page that asked has left')
      console.warn(`[consent] a wallet question waited for an installed Account's first list: ${ended ? 'it ended' : 'it did not end within the wait'}`)
      offer = await walletOffer()
      if (signal.aborted || !caller.stillOn(origin)) throw fail('closed', 'the page that asked has left')
      if (offer?.silent === true && !thisTimeOnly) return await silently(offer)
    }
    const release = holdCaller(caller)
    try {
      const drawnFrom = (from: ConnectOffer | undefined): QuestionSpec => codeGrantQuestion(display, content, softening, names, from, thisTimeOnly, !isWeb3site(origin))
      const spec = drawnFrom(offer)
      // An Account that answers its first list after the question was drawn joins the open question, and the wallet's first offer does when it came after the question stopped waiting (`./code-grant-follow.ts`); the answer is settled with the offer the question was last drawn from. A question with no wallet code in it follows nothing.
      const following = followOffer({ wallet: asked.some((row) => isWalletConnectCode(row.code)) ? wallet : undefined, drawn: { offer, spec }, again: walletOffer, specOf: drawnFrom })
      const result = await askCaller(caller, spec, signal, following?.follow)
      if (result.clicked !== true) throw fail('closed', 'the question was closed without an answer')
      if (result.response === NOT_NOW) return { decision: 'not-now', groups: [] }
      if (result.response !== ONLY_THIS_TIME && result.response !== ALLOW_ON_THIS_SITE) throw fail('closed', 'the question was closed without an answer')
      const chosen = new Set(result.chosen ?? [])
      const groups = groupsOf(content.rows, (index) => chosen.has(`r${String(index)}`), result.amounts)
      const walletCodes = groups.map((entry) => entry.code).filter(isWalletConnectCode)
      const answer: CodeGrantAnswer = { decision: result.response === ONLY_THIS_TIME || thisTimeOnly ? 'this-time' : 'remembered', groups }
      const answeredFrom = following?.current() ?? offer
      if (answeredFrom !== undefined && walletCodes.length > 0) {
        await settled(() => answeredFrom.settle('asked', { codes: walletCodes, separate: result.checkboxChecked, decision: answer.decision, groups, ...(result.option === undefined ? {} : answeredFrom.accounts === undefined ? { listId: result.option } : { account: result.option }) }))
      }
      return answer
    } finally {
      release()
    }
  }
}

/** The longest a question waits for the wallet to spell its address (a keyring may be asking to be unlocked); a later offer is not waited for: the plain question is drawn, and the offer joins it when the question starts to listen or the wallet next says its Accounts changed. */
const OFFER_WAIT_MS = 3_000

/** The longest a question about a wallet code waits for the first list of an installed Account that is being read (`WalletConnect.firstListsEnd`): the deadline of that call. A read that answers or fails ends the wait sooner. */
const ACCOUNT_LISTS_WAIT_MS = 10_000

/** Whether `work` ended within `ms`; false when the time or the asker's end came first. Never rejects. */
async function within (work: Promise<void>, ms: number, signal: AbortSignal): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => { resolve(false) }, ms)
    onAbort = () => { resolve(false) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([work.then(() => true, () => true), late])
  } finally {
    clearTimeout(timer)
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort)
  }
}

/** The offer, or undefined when the wallet failed, was slow, or the asker gave up. */
async function withinOffer (work: Promise<ConnectOffer | undefined>, signal: AbortSignal): Promise<ConnectOffer | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => { resolve(undefined) }, OFFER_WAIT_MS)
    onAbort = () => { resolve(undefined) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([work.catch((error: unknown): undefined => { console.error('[consent] the wallet could not read its address for a question:', error) }), late])
  } finally {
    clearTimeout(timer)
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort)
  }
}

/** Runs the wallet's record of an answer. One that cannot be kept ends the question unanswered, because the grant would otherwise give the page the address the person did not choose. */
async function settled (record: () => Promise<void>): Promise<void> {
  try {
    await record()
  } catch (error) {
    console.error('[consent] the wallet could not keep the answer:', error)
    throw fail('unavailable', 'the question was not answered')
  }
}

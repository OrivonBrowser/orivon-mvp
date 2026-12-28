// What an `<orivon-mark>` element shows, and what a page holding the grant may read of it. The browser has no display rule of
// its own: the graded mark follows the level the lead provider judged and the provider draws its look of it, and Web? is drawn
// only when nobody judged the subject. A page's `mark` attribute is honoured only by being the mark the resolution yields,
// so it never changes what is drawn (ADR-0210-a-web3site-places-a-web3-mark-the-browser-draws, decision 5).
import type { AddedMark, MarkGrade, MarkResult } from '../../contracts/index.js'
import type { MarkDraw } from '../../trust/mark-draw.js'
import { CARD_WARNINGS, subjectForCard } from '../../trust/mark-card.js'
import type { MarkCard } from '../../trust/mark-card.js'
import { warningLine, warningNote } from '../../trust/warning-words.js'
import { gradedWords } from '../../trust/provider-look.js'
import { MARK_LABELS } from '../../trust/web3-mark.js'
import { siteClassOfLevel } from '../../trust/site-class.js'
import { neutralMark } from '../browsing/page-mark.js'
import type { MarkWhy, PageMark } from '../browsing/page-mark.js'

/** Why an element is neutral for a reason the lookup did not find: it has no grant, the person switched Web3 Score's standard off, or it is past a bound. For the report. */
export type NeutralReason = Exclude<MarkWhy, 'judged'> | 'no-grant' | 'standard-off' | 'over-cap' | 'over-allowance'

/** What main settled for one element: the lookup's answer, or the bound that kept it from asking. */
export type MarkOutcome = { readonly kind: 'asked', readonly page: PageMark } | { readonly kind: 'neutral', readonly reason: NeutralReason }

export const neutralOutcome = (reason: NeutralReason): MarkOutcome => ({ kind: 'neutral', reason })
export const askedOutcome = (page: PageMark): MarkOutcome => ({ kind: 'asked', page })

/** The page the outcome stands for: a neutral outcome is a neutral lookup answer that carries no warning. */
export const pageOf = (outcome: MarkOutcome): PageMark => outcome.kind === 'asked' ? outcome.page : neutralMark(outcome.reason === 'no-grant' || outcome.reason === 'standard-off' || outcome.reason === 'over-cap' || outcome.reason === 'over-allowance' ? 'not-judged' : outcome.reason)

export const reasonOf = (outcome: MarkOutcome): NeutralReason | undefined =>
  outcome.kind === 'neutral' ? outcome.reason : outcome.page.why === 'judged' ? undefined : outcome.page.why

const gradedOf = (page: PageMark): MarkGrade => page.level === null ? 'unscored' : siteClassOfLevel(page.level)

/** Whether the element draws the red "!": some provider warns about the subject. */
const warnedOf = (page: PageMark): boolean => page.warnings.length > 0

/** The mark the verdict adds beside the graded one, as a page reads it. */
function addedMarks (page: PageMark): readonly AddedMark[] {
  const added = page.look?.added
  return added === undefined ? [] : [{ id: added.id, label: added.label }]
}

/**
 * What a granted page reads: the standard shape, whoever the provider is and however its marks look. `warned` is on a
 * graded verdict only: a Web? element draws the "!" for a warning, but its result stays what every neutral reason answers.
 */
export function resultOf (page: PageMark): MarkResult {
  if (page.level === null) return { graded: 'unscored' }
  const marks = addedMarks(page)
  return { graded: gradedOf(page), level: page.level, ...(page.provider === null ? {} : { provider: page.provider }), ...(marks.length === 0 ? {} : { providerMarks: marks }), ...(warnedOf(page) ? { warned: true as const } : {}) }
}

/** The label the graded mark reads: the provider's restyle of it when it has one. */
export const gradedLabel = (page: PageMark): string => page.look?.graded?.label ?? MARK_LABELS[gradedOf(page)]

/** What the browser's own surfaces call the lead provider. */
const shownProviderOf = (page: PageMark): string | null => page.shownProvider ?? page.provider

/** The tooltip and the accessible name. The provider is named only where it judged, which only a granted page's element reaches. */
export function wordsOf (page: PageMark): string {
  const warned = warningNote(page.warnings)
  const warning = warned === undefined ? '' : `. ${warned}`
  if (page.level === null || page.provider === null) return `${MARK_LABELS.unscored}: no Web3 Score provider has judged this${warning}. Press for details`
  const added = page.look?.added
  return `${gradedWords(gradedLabel(page), MARK_LABELS[gradedOf(page)])}: judged Level ${String(page.level)} by ${shownProviderOf(page) ?? ''}${added === undefined ? '' : `, marked ${added.label}`}${warning}. Press for details`
}

/**
 * The draw for the element in `slot`, for the subject it came with at `version`. `granted` is whether the page holds
 * `trust.score` now: without it the element is neutral, whatever the outcome says, and carries no result.
 */
export function drawOf (slot: number, version: number, outcome: MarkOutcome, granted: boolean): MarkDraw {
  const page = granted ? pageOf(outcome) : neutralMark('not-judged')
  return {
    slot,
    v: version,
    mark: gradedOf(page),
    warned: warnedOf(page),
    look: page.level === null ? undefined : page.look,
    words: wordsOf(page),
    result: granted ? resultOf(page) : undefined
  }
}

/** The longest provider name a warning line on the card holds. */
const CARD_NAME_CHARS = 40

/**
 * What the card shows for a pressed element. Without the grant nothing was asked, so the card names no provider and lists no
 * warning: it says why the mark is Web?.
 */
export function cardOf (subject: string, origin: string, granted: boolean, outcome: MarkOutcome, placedUnprotected: boolean): MarkCard {
  const page = granted ? pageOf(outcome) : neutralMark('not-judged')
  const why = granted ? reasonOf(outcome) ?? 'judged' : 'no-grant'
  return {
    subject: subjectForCard(subject),
    origin,
    graded: gradedOf(page),
    level: page.level,
    provider: shownProviderOf(page),
    look: page.level === null ? undefined : page.look,
    why,
    warnings: page.warnings.slice(0, CARD_WARNINGS).map((warning) => warningLine([warning], CARD_NAME_CHARS) ?? ''),
    placedUnprotected
  }
}

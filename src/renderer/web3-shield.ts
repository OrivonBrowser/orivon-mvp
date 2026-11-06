// The Web3 Score shield and the Web2 / Web2.5 / Web3 / Web? / Unprotected mark, both painted from
// one displayed Website level. Every surface that draws either takes it from here, so the two
// can never be drawn differently: the toolbar (`chrome/site-badges.ts`), the site-info popup, and
// the Web3 Score card, the question panel and the confirmation sheet. The mark's ids, labels and
// level rule are `src/trust/web3-mark.ts`, re-exported below; how the shield and the mark look is
// `pages/shared/web3-marks.css`, the one stylesheet every entry imports.
//
// The shield never changes shape: the same outline a new tab shows, grey until a level is known,
// then stroked in that level's colour. Painting only sets attributes, so a repaint never rebuilds
// either element.

import { differenceNote } from '../trust/mix-words.js'
import { judgeOf } from '../trust/provider-look.js'
import type { ProviderLook } from '../trust/provider-look.js'
import { markOfLevel, web3Mark } from '../trust/web3-mark.js'
import type { Web3Mark } from '../trust/web3-mark.js'
import { warningNote } from '../trust/warning-words.js'
import type { ScoreLevel } from '../trust/website-level.js'
import type { Web3Score } from '../main/browsing/site-trust.js'
import { path, svg } from './icons.js'
import { paintLook } from './pages/shared/mark-look.js'

/** lucide's `shield` (ISC licence), the icon set `index.html`'s other toolbar buttons are drawn from. */
const SHIELD_PATH = 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'

export { MARK_LABELS, markOfLevel, web3Mark } from '../trust/web3-mark.js'
export type { MarkId, Web3Mark } from '../trust/web3-mark.js'
export { paintAddedMark } from './pages/shared/mark-look.js'

/** Builds the shield element, in its "no level yet" state. */
export function web3Shield (): SVGSVGElement {
  const el = svg('0 0 24 24')
  el.classList.add('web3-shield')
  el.append(path(SHIELD_PATH, '2'))
  return el
}

/** `null` is "no level yet": a new tab, or a query still in flight. */
export function paintShield (el: SVGSVGElement, level: ScoreLevel | null): void {
  if (level === null) delete el.dataset['level']
  else el.dataset['level'] = String(level)
}

/**
 * Hidden with no level, so a new tab carries no mark at all. `warned` puts the red "!" after the mark (`web3-marks.css`), whatever the level.
 * `look` is how the provider that judged the page draws a graded mark (Web2, Web2.5, Web3): Web?, Unprotected and the "!" are
 * Orivon's own and never take it.
 */
export function paintMark (el: HTMLElement, level: ScoreLevel | null, unscored = false, unprotected = false, warned = false, look?: ProviderLook): void {
  el.hidden = level === null
  if (level === null) {
    delete el.dataset['mark']
    delete el.dataset['warned']
    el.textContent = ''
    paintLook(el, undefined)
    return
  }
  const id = markOfLevel(level, unscored, unprotected)
  const mark = web3Mark(level, unscored, unprotected)
  el.dataset['mark'] = mark
  if (warned) el.dataset['warned'] = 'true'
  else delete el.dataset['warned']
  el.textContent = mark
  paintLook(el, id === 'web2' || id === 'web25' || id === 'web3' ? look?.graded : undefined, look?.by)
}

/** Why a Level 2 page reads "Web?": no provider, a provider that could not be asked, or a score not there yet. */
function unscoredNote (score: Web3Score): string {
  if (score.noProvider) return ': no Web3 Score provider is chosen'
  if (score.unreachable) return ': the Web3 Score provider could not be reached, so Orivon will ask again'
  if (score.pending) return ': still checking with the Web3 Score provider'
  return ': no Web3 Score for this site yet'
}

/** The tooltip/`aria-label` text: the Website level, and anything that
 * makes it less than observed, a provider's judgement included (ADR-0006),
 * any provider that judged another level than the one shown, and every
 * warning, named by the provider that gave it, last.
 * The popup's own connection row carries the fuller glance. */
export function shieldLabel (score: Web3Score | null): string {
  if (score === null) return 'Web3 Score'
  const mark = web3Mark(score.level, score.unscored, score.unprotected)
  const base = mark === 'Unprotected'
    ? `Website level 1 (Unprotected): loaded over plain HTTP from ${score.server ?? 'its server'}, so anyone on the network could have changed it`
    : `Website level ${String(score.level)} (${mark})${mark === 'Web?' ? unscoredNote(score) : ''}`
  const warned = warningNote(score.warnings)
  const warning = warned === undefined ? '' : ` · ${warned}`
  if (score.overridden) return `${base} (developer override)${warning}`
  const others = differenceNote(score.disagreeing)
  // "Judged by" is said only of a level the provider gave; a mark it added at another level is named with the level it says.
  const judgedBy = judgeOf(score.judgedBy, score.look, score.level)
  const judged = judgedBy !== undefined ? `${base}, judged by ${judgedBy}${lookNote(score.look, mark)}` : `${base}${otherLevelNote(score.look)}`
  const capped = score.cappedBy === undefined ? judged : `${judged}, capped by its source (${score.cappedBy})`
  const shown = others === undefined ? capped : `${capped}; ${others}`
  return `${score.localDev ? `${shown} (developer mode)` : shown}${warning}`
}

/** The mark a provider added at a level it did not give, named with the level it did give. */
function otherLevelNote (look: ProviderLook | undefined): string {
  return look?.added === undefined ? '' : `, marked ${look.added.label} by ${look.by} (it says L${String(look.level)})`
}

/** What the provider's own marks add to the label: the wording it gave the graded mark when that differs, and the mark it added. */
function lookNote (look: ProviderLook | undefined, mark: Web3Mark): string {
  if (look === undefined) return ''
  const graded = look.graded !== undefined && look.graded.label !== mark ? ` (its mark: ${look.graded.label})` : ''
  const added = look.added === undefined ? '' : `, marked ${look.added.label}`
  return `${graded}${added}`
}

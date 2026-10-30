// The Web3 Score shield and the Web2 / Web2.5 / Web3 / Web? / Unprotected mark, both painted from
// one displayed Website level. The shield is shared between the toolbar
// (`main.ts`) and the site-info popup's connection row
// (`site-info/main-view.ts`), so the two can never draw it differently; the
// mark sits only at the right end of the address pill.
//
// The shield never changes shape: the same outline a new tab shows, grey
// until a level is known, then stroked in that level's colour
// (`styles/web3-level.css`). Painting only sets attributes, so a repaint never
// rebuilds either element.

import { differenceNote } from '../trust/mix-words.js'
import { siteClassOfLevel } from '../trust/site-class.js'
import { warningNote } from '../trust/warning-words.js'
import type { ScoreLevel } from '../trust/website-level.js'
import type { Web3Score } from '../main/browsing/site-trust.js'
import { path, svg } from './icons.js'

/** lucide's `shield` (ISC licence), the icon set `index.html`'s other toolbar buttons are drawn from. */
const SHIELD_PATH = 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'

export type Web3Mark = 'Web2' | 'Web2.5' | 'Web3' | 'Web?' | 'Unprotected'

/** Level 1 is Web2, Levels 2 and 3 are Web2.5, Level 4 is Web3. A Level 2 that no provider has scored (`unscored`) is Web?: it may yet be judged Level 3 or 4. A Level 1 page that came over plain HTTP (`unprotected`) is Unprotected, because anyone on the path could have changed it. */
export function web3Mark (level: ScoreLevel, unscored = false, unprotected = false): Web3Mark {
  if (unprotected && level === 1) return 'Unprotected'
  if (unscored && level === 2) return 'Web?'
  const siteClass = siteClassOfLevel(level)
  return siteClass === 'web2' ? 'Web2' : siteClass === 'web3' ? 'Web3' : 'Web2.5'
}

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

/** Hidden with no level, so a new tab carries no mark at all. `warned` puts the red "!" after the mark (styles/toolbar.css), whatever the level. */
export function paintMark (el: HTMLElement, level: ScoreLevel | null, unscored = false, unprotected = false, warned = false): void {
  el.hidden = level === null
  if (level === null) {
    delete el.dataset['mark']
    delete el.dataset['warned']
    el.textContent = ''
    return
  }
  const mark = web3Mark(level, unscored, unprotected)
  el.dataset['mark'] = mark
  if (warned) el.dataset['warned'] = 'true'
  else delete el.dataset['warned']
  el.textContent = mark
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
  const judged = score.judgedBy === undefined ? base : `${base}, judged by ${score.judgedBy}`
  const capped = score.cappedBy === undefined ? judged : `${judged}, capped by its source (${score.cappedBy})`
  const shown = others === undefined ? capped : `${capped}; ${others}`
  return `${score.localDev ? `${shown} (developer mode)` : shown}${warning}`
}

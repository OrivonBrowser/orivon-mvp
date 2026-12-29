// Paints the Web2 / Web2.5 / Web3 / Web? / Unprotected mark on an element from a level, in the look of the provider that gave
// the level when it has one (./mark-look.ts). The chrome and the cards take it from here through
// `../../web3-shield.ts`, which re-exports it; a page, such as the rows of Settings, imports it from here directly. It lives under pages/shared/ so
// an internal page can import it in development, as it does the stylesheet it feeds.
import type { ProviderLook } from '../../../trust/provider-look.js'
import { markOfLevel, web3Mark } from '../../../trust/web3-mark.js'
import type { ScoreLevel } from '../../../trust/website-level.js'
import { paintLook } from './mark-look.js'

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
  paintLook(el, id === 'web2' || id === 'web25' || id === 'web3' ? look?.graded : undefined, look?.by, mark)
}

/**
 * The accessible name of a Web3 Score badge: the level, who judged it, and, when the provider draws the graded mark in a word
 * of its own, the browser's word for it and the provider's ("level 1 (Web2), judged by P (its mark: Legacy)").
 */
export function badgeName (level: ScoreLevel | null, by: string | undefined, look: ProviderLook | undefined): string {
  if (level === null) return 'Web3 Score: not rated'
  const grade = web3Mark(level)
  const word = look?.graded?.label
  const restyled = word !== undefined && word !== grade
  return `Web3 Score level ${String(level)}${restyled ? ` (${grade})` : ''}${by === undefined ? '' : `, judged by ${by}${restyled ? ` (its mark: ${word})` : ''}`}`
}

// The mark an integration wears: what the Web3 Score providers say of it, drawn with the painter every surface shares. The
// graded mark is Web3, Web2.5 or Web2 by the level the provider gave, in the provider's look when it has one; Web? when none
// has judged it. A mark the provider added follows it. Both name the provider in their tooltip and accessible name. The rows
// and the page of an integration in Settings and the question panel draw it from here.
import { integrationMarkWords, readIntegrationMark } from '../../../trust/integration-mark.js'
import { h } from './dom.js'
import { paintAddedMark } from './mark-look.js'
import { paintMark } from './mark-paint.js'

/** The elements that draw `value` (a row's `mark`): none for a row with no mark or a value that is not one. */
export function markChips (value: unknown): HTMLElement[] {
  const mark = readIntegrationMark(value)
  if (mark === undefined) return []
  const words = integrationMarkWords(mark)
  const graded = h('span', { className: 'web3-mark small' })
  // No verdict is Web?: the mark of a Level 2 no provider judged.
  paintMark(graded, mark.level ?? 2, mark.level === null, false, mark.warning !== undefined, mark.look)
  graded.setAttribute('role', 'img')
  graded.setAttribute('aria-label', words)
  graded.title = words
  if (mark.look?.added === undefined) return [graded]
  const added = h('span', { className: 'web3-mark small', hidden: true })
  paintAddedMark(added, mark.look)
  return [graded, added]
}

// The share of a code read so far: a ring that fills, with "37% read" beside it. It is a progress bar to a screen reader, and its
// value is on the element (`data-progress`, 0 to 1) so that whatever drives the page can wait on it.

import { el, setText, svg } from './dom.js'
import { readWords } from './panel-model.js'

const RADIUS = 26
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export function createRing () {
  const arc = svg('circle', { class: 'ring-arc', cx: 32, cy: 32, r: RADIUS, fill: 'none', 'stroke-width': 6, 'stroke-linecap': 'round', transform: 'rotate(-90 32 32)', 'stroke-dasharray': CIRCUMFERENCE, 'stroke-dashoffset': CIRCUMFERENCE })
  const words = el('span', { class: 'ring-words', id: 'progress-words', text: readWords(0) })
  const node = el('div', { id: 'progress', class: 'ring', role: 'progressbar', 'aria-label': 'Share of the code read', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0, 'data-progress': 0 },
    svg('svg', { viewBox: '0 0 64 64', width: 64, height: 64, 'aria-hidden': 'true' },
      svg('circle', { class: 'ring-track', cx: 32, cy: 32, r: RADIUS, fill: 'none', 'stroke-width': 6 }),
      arc),
    words)
  return {
    node,
    /** @param {number} progress 0 to 1 */
    set (progress) {
      const share = Math.min(1, Math.max(0, progress))
      node.setAttribute('data-progress', String(share))
      node.setAttribute('aria-valuenow', String(Math.floor(share * 100)))
      arc.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE * (1 - share)))
      setText(words, readWords(share))
    }
  }
}

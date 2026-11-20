// The frame every type's page has: the title in the condensed face with the count of what the type holds and its glyph in a tile, the
// type's line under it, and 'Add from a site...' at the top right. `main.ts` keeps one frame over the view and shows it for a type's
// place, so what a view draws is the page's body; the frame is never replaced by a draw, so the keyboard in 'Add from a site...'
// (which the section keeps across draws) stays where it is.
import { h } from '../../shared/dom.js'
import type { TypeHead } from '../index-model.js'

export interface TypeFrame {
  readonly element: HTMLElement
  /** Shows the head of a type's page, or empties the frame (and lets go of 'Add from a site...') for any other place. */
  show: (head: TypeHead | null) => void
}

/** `add` is the section's 'Add from a site...', kept whole by the caller. */
export function typeFrame (add: HTMLElement): TypeFrame {
  const title = h('h2', { className: 'type-title pwo-title cond' })
  const count = h('span', { className: 'type-count' })
  const glyph = h('span', { className: 'type-glyph' })
  glyph.setAttribute('aria-hidden', 'true')
  const blurb = h('p', { className: 'type-blurb' })
  const row = h('div', { className: 'type-head-row' }, h('div', { className: 'type-head-title' }, title, count, glyph))
  const element = h('header', { className: 'type-frame', hidden: true })
  let shown = false
  let drawn: TypeHead['glyph'] = null

  return {
    element,
    show: (head) => {
      if (head === null) {
        if (shown) element.replaceChildren()
        shown = false
        element.hidden = true
        return
      }
      if (!shown) {
        row.append(add)
        element.replaceChildren(row, blurb)
        shown = true
      }
      element.hidden = false
      if (title.textContent !== head.label) title.textContent = head.label
      count.textContent = head.count === null ? '' : String(head.count)
      count.hidden = head.count === null
      if (drawn !== head.glyph) {
        drawn = head.glyph
        glyph.replaceChildren(...(head.glyph === null ? [] : [head.glyph()]))
      }
      glyph.hidden = head.glyph === null
      if (blurb.textContent !== head.blurb) blurb.textContent = head.blurb
    }
  }
}

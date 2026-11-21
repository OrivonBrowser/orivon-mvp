// What every part of an integration's page shares: a card with a heading over a block of lines, and a line with its label.
import { h } from '../../../shared/dom.js'

/** A card with a heading; `id` is its address for a test and a link. The card and its heading are the Info page's (`play.css`). */
export function frame (id: string, title: string, ...children: Array<Node | string | null>): HTMLElement {
  return h('section', { className: 'entry-section pwo-card', id: `section-${id}` }, h('h3', { className: 'entry-section-title pwo-sh cond', textContent: title }), ...children)
}

/** The well the popup's rows stand in on a card, in the popup's own colours (`entry-page.css`). */
export const popupWell = (...children: Array<Node | string | null>): HTMLElement => h('div', { className: 'pwe-well' }, ...children)

export function line (words: string, className = 'entry-line'): HTMLElement {
  return h('p', { className, textContent: words })
}

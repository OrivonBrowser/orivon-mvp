// What every part of an integration's page shares: a heading over a block of lines, and a line with its label.
import { h } from '../../../shared/dom.js'

/** A part with a heading; `id` is its address for a test and a link. */
export function frame (id: string, title: string, ...children: Array<Node | string | null>): HTMLElement {
  return h('section', { className: 'entry-section', id: `section-${id}` }, h('h3', { className: 'entry-section-title', textContent: title }), ...children)
}

export function line (words: string, className = 'entry-line'): HTMLElement {
  return h('p', { className, textContent: words })
}

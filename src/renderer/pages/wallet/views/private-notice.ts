// What a view of the sites' addresses draws in a private window, instead of anything it would read: main refuses these requests
// there, and the person is told where they are kept.
import { h } from '../../shared/dom.js'
import { SITES_PRIVATE } from '../words.js'

export function privateNotice (title: string): HTMLElement {
  return h('div', { className: 'private-note' }, h('h2', { textContent: title }), h('p', { className: 'private-words', textContent: SITES_PRIVATE }))
}

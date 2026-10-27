// A place the page names and no view fills yet. It says so plainly and has nothing to act on.
import { h, replaceChildren } from '../../shared/dom.js'
import type { PageView } from '../types.js'

export function pendingView (title: string): PageView {
  return {
    render: (root) => {
      replaceChildren(root,
        h('h2', { className: 'type-title', textContent: title }),
        h('p', { className: 'muted', textContent: 'Nothing to show here yet.' }))
    }
  }
}

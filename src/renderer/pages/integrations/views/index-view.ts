// The index: every place of the section as one row (its glyph, its name, how many it holds, a dot when it needs the
// person, a chevron), in the groups the registry gives, drawn when the address names the section itself. A row is a link
// to its place. The registry's list is `INDEX` (../registry.ts); this file only draws what `indexGroups` works out.
import { h, replaceChildren } from '../../shared/dom.js'
import { chevronRightIcon } from '../../shared/icons.js'
import { indexGroups } from '../index-model.js'
import { addressOfRest } from '../section-path.js'
import type { IndexItem, IndexLink, PageContext, PageView } from '../types.js'

/** The key under which a redraw gives the keyboard back to the row of `id`. */
export const indexKey = (id: string): string => `index:${id}`

function indexRow (link: IndexLink, ctx: PageContext): HTMLElement {
  const address = addressOfRest(link.rest)
  const row = h('a', {
    className: 'index-row',
    href: address,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(address) }
  },
  link.icon(),
  h('span', { className: 'index-label', textContent: link.label }),
  link.attention ? h('span', { className: 'dot warn', title: 'Something needs your attention' }) : null,
  link.count === null ? null : h('span', { className: 'index-count', textContent: String(link.count) }),
  chevronRightIcon())
  row.dataset['focus'] = indexKey(link.id)
  if (link.attention) row.setAttribute('aria-label', `${link.label}, something needs your attention`)
  return row
}

export function indexView (items: ReadonlyArray<IndexItem | 'separator'>): PageView {
  return {
    render: (root, _place, ctx) => {
      const index = h('nav', { className: 'index' },
        ...indexGroups(items, ctx.snapshot).map((group) => h('ul', { className: 'index-list' }, ...group.map((link) => h('li', null, indexRow(link, ctx))))))
      index.setAttribute('aria-label', 'Sections of Integrations')
      replaceChildren(root, index)
    },
    // A line of the index shows a count and a dot, never a mark.
    remark: () => true
  }
}

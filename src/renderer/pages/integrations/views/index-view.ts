// The index of the section: the shelf of packages, then the types of integration as tiles that preview who provides each, drawn when the address names
// the section itself. The registry's lines are `INDEX` (../registry.ts); this file composes what `indexGroups` works out with the shelf and the tiles.
import { h, replaceChildren } from '../../shared/dom.js'
import { indexGroups, typeFacts } from '../index-model.js'
import type { PageView, IndexItem } from '../types.js'
import { packageShelf } from './package-shelf.js'
import type { Shelf, ShelfScroll } from './package-shelf.js'
import { indexKey, typeTiles } from './type-tiles.js'

export { indexKey }

export function indexView (items: ReadonlyArray<IndexItem | 'separator'>): PageView {
  const types = typeFacts(items)
  const scroll: ShelfScroll = { left: 0 }
  let shelf: Shelf | undefined

  return {
    render: (root, _place, ctx) => {
      shelf?.dispose()
      const groups = indexGroups(items, ctx.snapshot)
      shelf = packageShelf(ctx, types, scroll)
      const kinds = groups[0]?.length ?? 0
      const section = h('section', { className: 'pwo-section pwo-types' },
        h('div', { className: 'pwo-sech' }, h('h2', { className: 'cond', id: 'pwo-types-h', textContent: 'Integration types' }), h('span', { textContent: `${String(kinds)} types` })),
        typeTiles(groups, ctx))
      section.setAttribute('aria-labelledby', 'pwo-types-h')
      replaceChildren(root, h('div', { className: 'pwo-index' }, shelf.element, section))
      shelf.restore()
      // The cards are read while the index is on show: a change that arrives meanwhile draws once more.
      void ctx.packages.refresh().then((changed) => { if (changed) ctx.repaint() })
    },
    leave: () => {
      shelf?.dispose()
      shelf = undefined
      scroll.left = 0
    },
    // The tiles and the cards show counts, dots and services' marks, never a row's Web3 mark.
    remark: () => true
  }
}

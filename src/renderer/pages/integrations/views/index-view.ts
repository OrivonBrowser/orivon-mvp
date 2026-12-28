// The index of the section: the shelf of packages, then the types of integration as tiles that preview who provides each, drawn when the address names
// the section itself. The registry's lines are `INDEX` (../registry.ts); this file composes what `indexGroups` works out with the shelf and the tiles.
import { h, replaceChildren } from '../../shared/dom.js'
import { indexGroups, typeFacts } from '../index-model.js'
import type { PageContext, PageView, IndexItem } from '../types.js'
import { packageShelf } from './package-shelf.js'
import type { Shelf, ShelfScroll } from './package-shelf.js'
import { indexKey, typeTiles } from './type-tiles.js'

export { indexKey }

export function indexView (items: ReadonlyArray<IndexItem | 'separator'>): PageView {
  const types = typeFacts(items)
  const scroll: ShelfScroll = { left: 0 }
  let shelf: Shelf | undefined
  /** The version of the cards the shelf shows (`PackagesFeed.version`). */
  let shelfVersion = -1
  let section: HTMLElement | undefined
  let drawnWith: PageContext | undefined

  return {
    render: (root, _place, ctx) => {
      drawnWith = ctx
      const groups = indexGroups(items, ctx.snapshot)
      // Unpacked is where folders are loaded for testing, not a kind of integration: the count leaves it out, as it leaves out Health.
      const kinds = (groups[0] ?? []).filter((item) => item.place.view !== 'unpacked').length
      const tiles = [
        h('div', { className: 'pwo-sech' }, h('h2', { className: 'cond', id: 'pwo-types-h', textContent: 'Integration types' }), h('span', { textContent: `${String(kinds)} types` })),
        typeTiles(groups, ctx)
      ]
      // A change main announced that no card shows leaves the shelf as it stands: it may be moving under the wheel.
      if (ctx.keepRows && shelf !== undefined && section !== undefined && shelfVersion === ctx.packages.version) replaceChildren(section, ...tiles)
      else {
        shelf?.dispose()
        shelf = packageShelf(ctx, types, scroll)
        shelfVersion = ctx.packages.version
        section = h('section', { className: 'pwo-section pwo-types' }, ...tiles)
        section.setAttribute('aria-labelledby', 'pwo-types-h')
        replaceChildren(root, h('div', { className: 'pwo-index' }, shelf.element, section))
        shelf.restore()
      }
      // The cards are read while the index is on show: a change that arrives meanwhile draws once more.
      void ctx.packages.refresh().then((changed) => { if (changed) ctx.repaint() })
    },
    leave: () => {
      shelf?.dispose()
      shelf = undefined
      drawnWith = undefined
      scroll.left = 0
    },
    // A verdict that lands changes no tile, but it can change the Web3 mark of a card: the cards are read again and the new marks are shown on the cards that stand, so a press on
    // one is never cut by a card drawn again; the index is drawn again only when a card changed in some other way.
    remark: () => {
      const ctx = drawnWith
      if (ctx !== undefined) {
        void ctx.packages.refresh().then((changed) => {
          if (!changed || drawnWith !== ctx) return
          if (!ctx.packages.marksOnly) { ctx.repaint(); return }
          shelf?.showMarks(ctx.packages.cards)
          shelfVersion = ctx.packages.version
        })
      }
      return true
    }
  }
}

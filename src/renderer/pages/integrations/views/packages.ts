// Every package, as the shelf's cards in a grid that fills the column, over them the chips that keep the packages holding one type of integration, and the
// count. The grid is drawn without pictures; one is asked for when its card comes into view. The chip the person chose is kept while the page is on show.
import { h, replaceChildren } from '../../shared/dom.js'
import { ALL_FILTER, filterNamed, filtersOf, keptBy, packageCountWords, sortedPackages } from '../all-packages-model.js'
import type { PackageFilter } from '../all-packages-model.js'
import { shelfCardOf } from '../package-model.js'
import { typeFacts } from '../index-model.js'
import type { IndexItem, PageView } from '../types.js'
import { cardView, watchPictures } from './package-card.js'
import type { PendingPicture } from './package-card.js'

const WAIT_FOR_PICTURES = '320px 0px'

/** The key under which a redraw gives the keyboard back to a part of the list. */
export const gridKey = (part: string): string => `grid:${part}`

const WORDS = {
  title: 'All packages',
  none: 'Packages are not available here.',
  filter: 'Filter by type'
}

export function packagesView (items: ReadonlyArray<IndexItem | 'separator'>): PageView {
  const types = typeFacts(items)
  let chosen = ALL_FILTER
  let watching: { disconnect: () => void } | null = null

  const stop = (): void => {
    watching?.disconnect()
    watching = null
  }

  return {
    render: (root, _place, ctx) => {
      stop()
      const feed = ctx.packages
      const rows = ctx.snapshot.rows
      const cards = sortedPackages(feed.cards)
      const filters = filtersOf(items, cards, rows)
      const filter = filterNamed(filters, chosen)
      const kept = keptBy(filter, cards, rows)

      const chip = (each: PackageFilter): HTMLButtonElement => {
        const button = h('button', { className: each.id === filter.id ? 'pwo-chip on' : 'pwo-chip', type: 'button' }, each.label, ' ', h('small', { textContent: String(each.count) }))
        button.setAttribute('aria-pressed', String(each.id === filter.id))
        button.dataset['focus'] = gridKey(`chip:${each.id}`)
        button.addEventListener('click', () => { chosen = each.id; ctx.repaint() })
        return button
      }
      const waiting: PendingPicture[] = []
      const grid = h('div', { className: 'pwo-grid' })
      for (const card of kept) {
        const { element, pic } = cardView(shelfCardOf(card, feed.icons), ctx, types, feed.pictureOf(card.name), gridKey)
        grid.append(element)
        if (card.hasPicture === true && feed.pictureOf(card.name) === undefined) waiting.push({ card, pic })
      }
      const chips = h('div', { className: 'pwo-chips', role: 'group' }, ...filters.map(chip))
      chips.setAttribute('aria-label', WORDS.filter)
      const title = h('h2', { className: 'pwo-title cond', id: 'pwo-all-h', textContent: WORDS.title })
      const section = h('section', { className: 'pwo-all' },
        h('header', { className: 'pwo-allhead' }, title, feed.available ? h('span', { className: 'pwo-count', role: 'status', textContent: packageCountWords(kept.length) }) : null),
        feed.available ? chips : null,
        feed.available ? grid : h('p', { className: 'muted', textContent: WORDS.none }))
      section.setAttribute('aria-labelledby', 'pwo-all-h')
      replaceChildren(root, section)
      watching = watchPictures(feed, waiting, null, WAIT_FOR_PICTURES)
      // The cards are read while the list is on show: a change that arrives meanwhile draws once more.
      void feed.refresh().then((changed) => { if (changed) ctx.repaint() })
    },
    leave: () => {
      stop()
      chosen = ALL_FILTER
    }
  }
}

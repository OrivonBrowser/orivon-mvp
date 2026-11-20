// The types of integration as tiles: a glyph, the name in condensed capitals, how many integrations the type holds, and under them the packages that provide
// it, as square marks with a short name below. A tile opens the type's place; Health is the last, wide tile. Drawn from the registry's lines and the cards of the shelf.
import { h } from '../../shared/dom.js'
import { chevronRightIcon } from '../../shared/icons.js'
import { addressOfRest } from '../section-path.js'
import { providersOf, providesOf } from '../package-model.js'
import type { Chip, TileProviders } from '../package-model.js'
import type { IndexGroup, IndexLink, PageContext } from '../types.js'
import { markView } from './mark-view.js'

/** The key under which a redraw gives the keyboard back to the tile of `id`. */
export const indexKey = (id: string): string => `index:${id}`

function chipView (chip: Chip): HTMLElement {
  const mark = h('span', { className: chip.mark.src === undefined ? 'pwo-cm lt' : 'pwo-cm', title: chip.name }, markView(chip.mark, 'pwo-cmi'))
  mark.setAttribute('role', 'img')
  mark.setAttribute('aria-label', chip.name)
  return h('span', { className: 'pwo-chp' }, mark, h('span', { className: 'pwo-cn', textContent: chip.short }))
}

function moreView (providers: TileProviders): HTMLElement {
  const more = h('span', { className: 'pwo-cm more', title: providers.moreTitle, textContent: `+${String(providers.more)}` })
  more.setAttribute('role', 'img')
  more.setAttribute('aria-label', providers.moreTitle)
  return h('span', { className: 'pwo-chp' }, more, h('span', { className: 'pwo-cn', textContent: 'more' }))
}

function tile (link: IndexLink, ctx: PageContext, last: boolean): HTMLElement {
  const address = addressOfRest(link.rest)
  const providers = providersOf(providesOf(link.place), ctx.packages.cards, ctx.snapshot.rows, ctx.packages.icons)
  const heading = h('span', { className: 'pwo-tn cond' }, h('span', { className: 'index-label', textContent: link.label }),
    link.count === null ? null : h('span', { className: 'index-count pwo-bdg', textContent: String(link.count) }))
  const top = h('span', { className: 'pwo-tt' },
    h('span', { className: 'pwo-tg' }, link.icon()), heading,
    link.attention ? h('span', { className: 'pwo-warn' }, h('span', { className: 'dot warn' }), 'Needs attention') : null,
    chevronRightIcon())
  top.lastElementChild?.classList.add('pwo-chev')
  const chips = providers.chips.length === 0 ? null : h('span', { className: 'pwo-chps' }, ...providers.chips.map(chipView), providers.more === 0 ? null : moreView(providers))
  const row = h('a', {
    className: last ? 'index-row pwo-tl hlt' : 'index-row pwo-tl',
    href: address,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(address) }
  }, top, chips)
  row.dataset['focus'] = indexKey(link.id)
  if (link.attention) row.setAttribute('aria-label', `${link.label}, something needs your attention`)
  return row
}

/** One list for each group of the registry: the grid of the types, then Health alone. */
export function typeTiles (groups: readonly IndexGroup[], ctx: PageContext): HTMLElement {
  const lists = groups.map((group, at) => h('ul', { className: at === groups.length - 1 && groups.length > 1 ? 'index-list pwo-wide' : 'index-list' },
    ...group.map((link) => h('li', null, tile(link, ctx, at === groups.length - 1 && groups.length > 1)))))
  const nav = h('nav', { className: 'index' }, ...lists)
  nav.setAttribute('aria-label', 'Sections of Integrations')
  return nav
}

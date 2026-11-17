// The shelf of packages: a capsule card for each package, scrolling sideways one card at a time. A card's field is its picture, or its mark on the package's
// tint, fading into its name; under the name are the pairs of a type's glyph and a mark, one for each kind of integration the package holds, and below,
// Open GUI (only for a package that has a page), Info, and where the package comes from. The cards are drawn without pictures; one is asked for when its card
// comes into view, and kept for the life of the page.
import { h } from '../../shared/dom.js'
import { badgeCheckIcon } from '../../shared/integration-icons.js'
import { chevronLeftIcon, chevronRightIcon, playIcon } from '../../shared/icons.js'
import { ALL_PACKAGES_PATH, shelfCardOf } from '../package-model.js'
import type { ShelfCard } from '../package-model.js'
import type { TypeFacts } from '../index-model.js'
import type { IntegrationType, PackageCard, PageContext } from '../types.js'
import { markView } from './mark-view.js'

/** Where the shelf was scrolled to, kept by the index across its redraws. */
export interface ShelfScroll {
  left: number
}

export interface Shelf {
  readonly element: HTMLElement
  /** Puts the scroll back, once the element is on the page. */
  restore: () => void
  /** Stops watching the cards and the shelf's size. */
  dispose: () => void
}

const WAIT_FOR_PICTURES = '0px 320px'

/** The key under which a redraw gives the keyboard back to a control of the shelf. */
export const shelfKey = (part: string): string => `shelf:${part}`

const WORDS = {
  title: 'Packages',
  none: 'Packages are not available here.',
  all: 'See all packages'
}

function link (className: string, href: string, key: string, ...children: Array<Node | string>): HTMLAnchorElement {
  const a = h('a', { className, href }, ...children)
  a.dataset['focus'] = key
  return a
}

function pairView (pair: ShelfCard['pairs'][number], types: ReadonlyMap<IntegrationType, TypeFacts>): HTMLElement {
  const glyph = types.get(pair.type)?.icon()
  glyph?.classList.add('pwo-pg')
  return h('span', { className: 'pwo-pair' }, glyph, h('i', { className: 'pwo-join' }), markView(pair.mark, 'pwo-pm'))
}

/** The field of a card: its picture over the tint pattern when it was loaded, the pattern alone until then. */
function pictureOf (src: string | undefined): HTMLElement {
  const pic = h('div', { className: 'pwo-pic' })
  if (src !== undefined) pic.append(h('img', { className: 'pwo-picture', src, alt: '', draggable: false }))
  return pic
}

function cardView (card: ShelfCard, ctx: PageContext, types: ReadonlyMap<IntegrationType, TypeFacts>, picture: string | undefined): { readonly element: HTMLElement, readonly pic: HTMLElement } {
  const pic = pictureOf(picture)
  const mark = h('div', { className: 'pwo-mk' }, markView(card.mark, 'pwo-mark'))
  const pairs = h('div', { className: 'pwo-pairs' }, ...card.pairs.map((pair) => pairView(pair, types)), card.morePairs === 0 ? null : h('span', { className: 'pwo-pairs-more', textContent: `+${String(card.morePairs)}` }))
  const art = h('div', { className: 'pwo-art' }, pic,
    h('span', { className: 'pwo-tag cond', textContent: card.countWords }), mark,
    h('div', { className: 'pwo-scrim' }),
    h('div', { className: 'pwo-cover' }, h('h3', { className: 'pwo-cname', textContent: card.title }), pairs))
  const gui = card.hasGui
    ? link('pwo-play', card.guiAddress, shelfKey(`${card.name}:gui`), playIcon(), 'Open GUI')
    : null
  gui?.setAttribute('aria-label', card.guiLabel)
  const info = link('pwo-info', card.infoPath, shelfKey(`${card.name}:info`), 'Info')
  info.setAttribute('aria-label', card.infoLabel)
  info.addEventListener('click', (event) => { event.preventDefault(); ctx.navigate(card.infoPath) })
  const verified = card.verified ? h('span', { className: 'pwo-verified', title: 'The name is this site\'s own' }, badgeCheckIcon(), h('span', { className: 'visually-hidden', textContent: 'Verified name' })) : null
  const element = h('article', { className: 'pwo-cap' }, art, h('div', { className: 'pwo-bar' }, gui, info, h('span', { className: 'pwo-orig' }, card.origin, verified)))
  element.style.setProperty('--tint', card.tint)
  element.dataset['package'] = card.name
  return { element, pic }
}

export function packageShelf (ctx: PageContext, types: ReadonlyMap<IntegrationType, TypeFacts>, scroll: ShelfScroll): Shelf {
  const feed = ctx.packages
  const cards = feed.cards
  const waiting: Array<{ readonly card: PackageCard, readonly pic: HTMLElement }> = []
  const watchers: Array<{ disconnect: () => void }> = []

  const row = h('div', { className: 'pwo-shelf', role: 'region', tabIndex: 0 })
  row.setAttribute('aria-label', 'Packages')
  row.dataset['focus'] = shelfKey('row')
  for (const card of cards) {
    const { element, pic } = cardView(shelfCardOf(card, feed.icons), ctx, types, feed.pictureOf(card.name))
    row.append(element)
    if (card.hasPicture === true && feed.pictureOf(card.name) === undefined) waiting.push({ card, pic })
  }

  const arrow = (side: 'left' | 'right'): HTMLButtonElement => {
    const button = h('button', { className: `pwo-arr ${side === 'left' ? 'l' : 'r'}`, type: 'button' }, side === 'left' ? chevronLeftIcon() : chevronRightIcon())
    button.setAttribute('aria-label', `Scroll the shelf ${side}`)
    button.dataset['focus'] = shelfKey(side)
    return button
  }
  const left = arrow('left')
  const right = arrow('right')
  const thumb = h('div', { className: 'pwo-thumb' })
  const progress = h('div', { className: 'pwo-prog' }, thumb)
  progress.setAttribute('aria-hidden', 'true')

  /** The arrows and the thumb say where the shelf is; an arrow that cannot move is out of sight and out of the tab order. */
  const update = (): void => {
    const room = row.scrollWidth - row.clientWidth
    const hide = (button: HTMLButtonElement, hidden: boolean): void => {
      if (hidden && button === document.activeElement) row.focus()
      button.hidden = hidden
      button.tabIndex = hidden ? -1 : 0
    }
    hide(left, !(row.scrollLeft > 1))
    hide(right, !(row.scrollLeft < room - 1))
    progress.hidden = !(room > 1)
    const visible = row.scrollWidth > 0 ? row.clientWidth / row.scrollWidth : 1
    thumb.style.width = `${(visible * 100).toFixed(1)}%`
    thumb.style.left = `${((room > 0 ? row.scrollLeft / room : 0) * (1 - visible) * 100).toFixed(1)}%`
  }
  const slide = (direction: -1 | 1): void => {
    const first = row.firstElementChild as HTMLElement | null
    const step = first === null ? row.clientWidth : first.getBoundingClientRect().width + 18
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    row.scrollBy({ left: direction * step, behavior: calm ? 'auto' : 'smooth' })
  }
  left.addEventListener('click', () => { slide(-1) })
  right.addEventListener('click', () => { slide(1) })
  row.addEventListener('scroll', () => { scroll.left = row.scrollLeft; update() }, { passive: true })

  if (typeof ResizeObserver === 'function') {
    const sizes = new ResizeObserver(update)
    sizes.observe(row)
    watchers.push(sizes)
  }
  const wanted = (): void => {
    if (waiting.length === 0) return
    const arrive = (pending: { readonly card: PackageCard, readonly pic: HTMLElement }): void => {
      void feed.loadPicture(pending.card).then((arrived) => {
        const src = arrived ? feed.pictureOf(pending.card.name) : undefined
        if (src !== undefined && pending.pic.isConnected) pending.pic.replaceChildren(h('img', { className: 'pwo-picture', src, alt: '', draggable: false }))
      })
    }
    if (typeof IntersectionObserver !== 'function') { waiting.forEach(arrive); return }
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        seen.unobserve(entry.target)
        const pending = waiting.find((each) => each.pic.parentElement === entry.target)
        if (pending !== undefined) arrive(pending)
      }
    }, { root: row, rootMargin: WAIT_FOR_PICTURES })
    for (const pending of waiting) if (pending.pic.parentElement !== null) seen.observe(pending.pic.parentElement)
    watchers.push(seen)
  }

  const all = link('', ALL_PACKAGES_PATH, shelfKey('all'), WORDS.all, chevronRightIcon())
  all.addEventListener('click', (event) => { event.preventDefault(); ctx.navigate(ALL_PACKAGES_PATH) })
  const heading = h('h2', { className: 'cond', id: 'pwo-packages-h', textContent: WORDS.title })
  const section = h('section', { className: 'pwo-section pwo-packages' },
    h('div', { className: 'pwo-sech' }, heading, h('span', { textContent: feed.available ? `${String(cards.length)} packages` : '' })),
    feed.available
      ? h('div', { className: 'pwo-shelfwrap' }, left, row, right)
      : h('p', { className: 'muted', textContent: WORDS.none }),
    feed.available ? progress : null,
    feed.available ? h('div', { className: 'pwo-seeall' }, all) : null)
  section.setAttribute('aria-labelledby', 'pwo-packages-h')

  return {
    element: section,
    restore: () => {
      row.scrollLeft = scroll.left
      update()
      wanted()
    },
    dispose: () => { for (const watcher of watchers.splice(0)) watcher.disconnect() }
  }
}

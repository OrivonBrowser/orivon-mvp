// The shelf of packages: a capsule card (`package-card.ts`) for each package, scrolling sideways one card at a time. The cards are drawn without pictures; one is
// asked for when its card comes into view, and kept for the life of the page.
import { h } from '../../shared/dom.js'
import { chevronLeftIcon, chevronRightIcon } from '../../shared/icons.js'
import { ALL_PACKAGES_PATH, shelfCardOf, STORE_ADDRESS } from '../package-model.js'
import { showMark } from '../../shared/integration-mark-view.js'
import { shelfWheelPixels } from '../shelf-wheel.js'
import type { TypeFacts } from '../index-model.js'
import type { IntegrationType, PackageCard, PageContext } from '../types.js'
import { cardView, link, watchPictures } from './package-card.js'
import type { PendingPicture } from './package-card.js'

/** Where the shelf was scrolled to, kept by the index across its redraws. */
export interface ShelfScroll {
  left: number
}

export interface Shelf {
  readonly element: HTMLElement
  /** Puts the scroll back, once the element is on the page. */
  restore: () => void
  /** Shows the Web3 mark each card of `cards` wears on the card that stands, with no card drawn again. */
  showMarks: (cards: readonly PackageCard[]) => void
  /** Stops watching the cards and the shelf's size. */
  dispose: () => void
}

const WAIT_FOR_PICTURES = '0px 320px'

/** How long after the last turn of the wheel the shelf goes back to snapping on a card. */
const WHEEL_IDLE_MS = 160

/** The key under which a redraw gives the keyboard back to a control of the shelf. */
export const shelfKey = (part: string): string => `shelf:${part}`

const WORDS = {
  title: 'Packages',
  none: 'Packages are not available here.',
  all: 'See all packages',
  store: 'Find more in Orivon Store'
}

export function packageShelf (ctx: PageContext, types: ReadonlyMap<IntegrationType, TypeFacts>, scroll: ShelfScroll): Shelf {
  const feed = ctx.packages
  const cards = feed.cards
  const waiting: PendingPicture[] = []
  const watchers: Array<{ disconnect: () => void }> = []
  const slots = new Map<string, HTMLElement>()

  const row = h('div', { className: 'pwo-shelf', role: 'region', tabIndex: 0 })
  row.setAttribute('aria-label', 'Packages')
  row.dataset['focus'] = shelfKey('row')
  for (const card of cards) {
    const { element, pic, web3 } = cardView(shelfCardOf(card, feed.icons), ctx, types, feed.pictureOf(card.name), shelfKey)
    row.append(element)
    slots.set(card.name, web3)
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
  /** The shelf with the arrows over its ends: the wheel is taken over all of it. */
  const wrap = h('div', { className: 'pwo-shelfwrap' }, left, row, right)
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

  // A vertical turn of the wheel over the shelf moves the shelf sideways and not the page (`shelfWheelPixels`). The shelf snaps on a card, which would put every notch back, so it
  // stops snapping while the wheel turns and snaps on the nearest card once it rests. The listener is not passive: it holds the page still.
  let resting: ReturnType<typeof setTimeout> | undefined
  wrap.addEventListener('wheel', (event) => {
    const move = shelfWheelPixels(event, { overflows: row.scrollWidth - row.clientWidth > 1, width: row.clientWidth })
    if (move === null) return
    event.preventDefault()
    row.classList.add('pwo-wheeling')
    row.scrollLeft += move
    clearTimeout(resting)
    resting = setTimeout(() => { row.classList.remove('pwo-wheeling') }, WHEEL_IDLE_MS)
  }, { passive: false })

  if (typeof ResizeObserver === 'function') {
    const sizes = new ResizeObserver(update)
    sizes.observe(row)
    watchers.push(sizes)
  }
  const wanted = (): void => {
    const seen = watchPictures(feed, waiting, row, WAIT_FOR_PICTURES)
    if (seen !== null) watchers.push(seen)
  }

  const all = link('', ALL_PACKAGES_PATH, shelfKey('all'), WORDS.all, chevronRightIcon())
  all.addEventListener('click', (event) => { event.preventDefault(); ctx.navigate(ALL_PACKAGES_PATH) })
  // The store is a site: main opens a link of an internal page in a tab of its own, so the index stays where it is.
  const store = h('a', { className: 'pwo-store', href: STORE_ADDRESS, textContent: WORDS.store, target: '_blank', rel: 'noopener noreferrer' })
  store.dataset['focus'] = shelfKey('store')
  const heading = h('h2', { className: 'cond', id: 'pwo-packages-h', textContent: WORDS.title })
  const section = h('section', { className: 'pwo-section pwo-packages' },
    h('div', { className: 'pwo-sech' }, heading, h('span', { textContent: feed.available ? `${String(cards.length)} packages` : '' })),
    feed.available
      ? wrap
      : h('p', { className: 'muted', textContent: WORDS.none }),
    feed.available ? progress : null,
    feed.available ? h('div', { className: 'pwo-seeall' }, all, store) : null)
  section.setAttribute('aria-labelledby', 'pwo-packages-h')

  return {
    element: section,
    restore: () => {
      row.scrollLeft = scroll.left
      update()
      wanted()
    },
    showMarks: (shown) => { for (const card of shown) { const slot = slots.get(card.name); if (slot !== undefined) showMark(slot, card.levelMark) } },
    dispose: () => { clearTimeout(resting); for (const watcher of watchers.splice(0)) watcher.disconnect() }
  }
}

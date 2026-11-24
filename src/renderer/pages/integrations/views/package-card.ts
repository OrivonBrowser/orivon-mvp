// The capsule card of a package, which the shelf and the list of every package both draw: its field is its picture, or its mark on the package's tint, fading
// into its name, with the Web3 mark beside the name when all of the package is Web3; under the name are the pairs of a type's glyph and a mark, one for each kind of integration the package holds, and below, Open GUI (only for
// a package that has a page), Info, and where the package comes from. A card is drawn with no picture; `watchPictures` asks for one when its card comes into view.
import { h } from '../../shared/dom.js'
import { badgeCheckIcon } from '../../shared/integration-icons.js'
import { showMark } from '../../shared/integration-mark-view.js'
import { playIcon } from '../../shared/icons.js'
import { GUI_PAGE, guiPlaceOf } from '../package-model.js'
import type { ShelfCard } from '../package-model.js'
import type { TypeFacts } from '../index-model.js'
import type { PackagesFeed } from '../packages-feed.js'
import type { IntegrationType, PackageCard, PageContext } from '../types.js'
import { markView } from './mark-view.js'

/** The key under which a redraw gives the keyboard back to a part of a card: each place that draws cards has its own prefix. */
export type CardKey = (part: string) => string

/** A card whose picture has not arrived, and the field it will be drawn in. */
export interface PendingPicture {
  readonly card: PackageCard
  readonly pic: HTMLElement
}

export function link (className: string, href: string, key: string, ...children: Array<Node | string>): HTMLAnchorElement {
  const a = h('a', { className, href }, ...children)
  a.dataset['focus'] = key
  return a
}

/**
 * A link to the page of the package `name`, as `link` makes one, that opens it through main. The page that draws it stays on its own place and never loads another of the
 * browser's pages by itself, so the address in its `href` is for reading and copying, and a press asks main to open the package's page (`ctx.openPage`).
 */
export function guiLink (className: string, name: string, address: string, key: string, ctx: PageContext, ...children: Array<Node | string>): HTMLAnchorElement {
  const a = link(className, address, key, ...children)
  a.addEventListener('click', (event) => { event.preventDefault(); ctx.openPage(GUI_PAGE, guiPlaceOf(name)) })
  return a
}

/** The mark of a name that is its site's own; its words are read out only, unless the page shows them beside it (`shown`). */
export function verifiedMark (shown = false): HTMLElement {
  return h('span', { className: 'pwo-verified', title: 'The name is this site\'s own' }, badgeCheckIcon(), h('span', { className: shown ? 'pwo-verified-words' : 'visually-hidden', textContent: 'Verified name' }))
}

/**
 * The slot that holds the Web3 mark of a package, the one every other row of the section wears (`showMark`), on the plate that keeps its ink readable over the dark cover a card
 * and the Info page's hero are drawn on. `value` is what main sent, read again by the painter; the slot is hidden when there is no mark to draw. A card keeps its slot, so a
 * verdict that lands is shown with `showMark` where the card stands.
 */
export function markSlot (value: unknown): HTMLElement {
  const slot = h('span', { className: 'pwo-wm' })
  showMark(slot, value)
  return slot
}

function pairView (pair: ShelfCard['pairs'][number], types: ReadonlyMap<IntegrationType, TypeFacts>): HTMLElement {
  const glyph = types.get(pair.type)?.icon()
  glyph?.classList.add('pwo-pg')
  return h('span', { className: 'pwo-pair' }, glyph, h('i', { className: 'pwo-join' }), markView(pair.mark, 'pwo-pm'))
}

/** The field of a card: its picture over the tint pattern when it was loaded, the pattern alone until then. */
export function pictureField (src: string | undefined): HTMLElement {
  const pic = h('div', { className: 'pwo-pic' })
  if (src !== undefined) pic.append(pictureImage(src))
  return pic
}

export const pictureImage = (src: string): HTMLElement => h('img', { className: 'pwo-picture', src, alt: '', draggable: false })

export function cardView (card: ShelfCard, ctx: PageContext, types: ReadonlyMap<IntegrationType, TypeFacts>, picture: string | undefined, key: CardKey): { readonly element: HTMLElement, readonly pic: HTMLElement, readonly web3: HTMLElement } {
  const pic = pictureField(picture)
  const web3 = markSlot(card.levelMark)
  const mark = h('div', { className: 'pwo-mk' }, markView(card.mark, 'pwo-mark'))
  const pairs = h('div', { className: 'pwo-pairs' }, ...card.pairs.map((pair) => pairView(pair, types)), card.morePairs === 0 ? null : h('span', { className: 'pwo-pairs-more', textContent: `+${String(card.morePairs)}` }))
  const art = h('div', { className: 'pwo-art' }, pic,
    h('span', { className: 'pwo-tag cond', textContent: card.countWords }), mark,
    h('div', { className: 'pwo-scrim' }),
    h('div', { className: 'pwo-cover' }, h('div', { className: 'pwo-cn1' }, h('h3', { className: 'pwo-cname', textContent: card.title }), web3), pairs))
  const gui = card.hasGui
    ? guiLink('pwo-play', card.name, card.guiAddress, key(`${card.name}:gui`), ctx, playIcon(), 'Open GUI')
    : null
  gui?.setAttribute('aria-label', card.guiLabel)
  const info = link('pwo-info', card.infoPath, key(`${card.name}:info`), 'Info')
  info.setAttribute('aria-label', card.infoLabel)
  info.addEventListener('click', (event) => { event.preventDefault(); ctx.navigate(card.infoPath) })
  const element = h('article', { className: 'pwo-cap' }, art, h('div', { className: 'pwo-bar' }, gui, info, h('span', { className: 'pwo-orig' }, card.origin, card.verified ? verifiedMark() : null)))
  element.style.setProperty('--tint', card.tint)
  element.dataset['package'] = card.name
  return { element, pic, web3 }
}

/**
 * Asks for the picture of each waiting card once its field comes into view, `margin` ahead of it, and draws it there. `root` is the element that scrolls the
 * cards (the shelf), or null for the page's own scrolling. Returns what stops the watching.
 */
export function watchPictures (feed: PackagesFeed, waiting: readonly PendingPicture[], root: Element | null, margin: string): { disconnect: () => void } | null {
  if (waiting.length === 0) return null
  const arrive = (pending: PendingPicture): void => {
    void feed.loadPicture(pending.card).then((arrived) => {
      const src = arrived ? feed.pictureOf(pending.card.name) : undefined
      if (src !== undefined && pending.pic.isConnected) pending.pic.replaceChildren(pictureImage(src))
    })
  }
  if (typeof IntersectionObserver !== 'function') { waiting.forEach(arrive); return null }
  const seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      seen.unobserve(entry.target)
      const pending = waiting.find((each) => each.pic.parentElement === entry.target)
      if (pending !== undefined) arrive(pending)
    }
  }, { root, rootMargin: margin })
  for (const pending of waiting) if (pending.pic.parentElement !== null) seen.observe(pending.pic.parentElement)
  return seen
}

// A package's mark in the index: the bundled mark or the icon main vetted, in an `img` that `className` sizes, else the letter tile of its name.
import { h } from '../../shared/dom.js'
import { letterTile } from '../../shared/letter-tile.js'
import type { MarkRef } from '../package-model.js'

/** An image that fails to load is replaced by the tile, so a card never shows a broken image. The mark is decoration: the name beside it is what is read out. */
export function markView (mark: MarkRef, className: string): HTMLElement {
  if (mark.src === undefined) return letterTile(mark.name, className)
  const img = h('img', { className: `${className} service-mark`, src: mark.src, alt: '', draggable: false })
  img.setAttribute('aria-hidden', 'true')
  img.addEventListener('error', () => { img.replaceWith(letterTile(mark.name, className)) }, { once: true })
  return img
}

// The PATH strip: one slim box that reads what happens to a request now, left to right, as small chips joined by arrows. It draws any
// `RequestPath` (`path-model.ts` builds them); a list puts it over the rows it describes, and it is made again with every draw, so it
// follows the controls under it.
import { h } from '../../shared/dom.js'
import { globeIcon } from '../../shared/globe-icon.js'
import { checkIcon, closeIcon, icon, searchGlassIcon, webIcon } from '../../shared/icons.js'
import { linkIcon, shieldTickIcon } from '../../shared/integration-icons.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { path } from '../../shared/svg-primitives.js'
import type { PathChip, PathGlyph, PathMark, RequestPath } from '../path-model.js'
import { askIcon, systemIcon } from './link-choice-icons.js'

const powerIcon = (): SVGSVGElement => icon((el) => { el.append(path('M12 2v10', '2'), path('M18.4 6.6a9 9 0 1 1-12.77.04', '2')) })

const globe = (): SVGSVGElement => { const drawn = globeIcon(); drawn.classList.add('icon'); return drawn }

const GLYPHS: Readonly<Record<PathGlyph, () => SVGSVGElement>> = {
  request: globe,
  link: linkIcon,
  done: checkIcon,
  miss: closeIcon,
  shield: shieldTickIcon,
  power: powerIcon,
  ask: askIcon,
  system: systemIcon,
  search: searchGlassIcon,
  web3: webIcon,
  web2: globe
}

const arrow = (lit: boolean): SVGSVGElement => {
  const drawn = icon((el) => { el.append(path('M5 12h14', '2'), path('M13 6l6 6-6 6', '2')) })
  drawn.classList.add('path-arrow')
  if (lit) drawn.classList.add('lit')
  return drawn
}

function markView (mark: PathMark): HTMLElement {
  if (mark.kind === 'glyph') return h('span', { className: 'path-mark glyph' }, GLYPHS[mark.glyph]())
  const tile = serviceIcon(mark.icon, mark.name, 'path-mk', 'span', mark.iconUrl)
  return h('span', { className: 'path-mark' }, tile)
}

function chipView (chip: PathChip): HTMLElement {
  const text = h('span', { className: 'path-text' },
    chip.pre === undefined ? null : h('span', { className: 'path-pre', textContent: chip.pre }),
    h('b', { className: chip.mono === true ? 'path-word mono' : 'path-word', textContent: chip.text }),
    chip.post === undefined ? null : h('span', { className: 'path-pre', textContent: chip.post }))
  return h('li', { className: 'path-step' },
    h('span', { className: `path-chip ${chip.look}`, title: chip.title }, markView(chip.mark), text, chip.tag === undefined ? null : h('em', { className: 'path-tag', textContent: chip.tag })),
    chip.look === 'answer' || chip.look === 'miss' ? null : arrow(chip.lit))
}

/**
 * The strip for `request`. Its sentence is its accessible name and the chips are hidden from a screen reader, which would otherwise read
 * the same path twice.
 */
export function pathStrip (request: RequestPath): HTMLElement {
  const list = h('ol', { className: 'path-list' }, ...request.chips.map(chipView))
  list.setAttribute('aria-hidden', 'true')
  const strip = h('section', { className: 'path-strip', role: 'group' },
    h('span', { className: 'path-label cond', textContent: 'Path' }),
    list)
  strip.setAttribute('aria-label', `Path of a request: ${request.words}`)
  return strip
}

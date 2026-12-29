// One icon per line of the Integrations sidebar, and the mark Settings' own sidebar gives the section. Built like every
// icon of these pages (`icons.ts`): the shared primitives, 24x24, stroke `currentColor`, class `icon`, never innerHTML. The
// glyphs not already in `icons.ts` or `grant-icons.ts` are lucide's (ISC licence, https://lucide.dev), path data ported by hand.
import { globeIcon } from './globe-icon.js'
import { networkIcon, shieldCheckIcon } from './grant-icons.js'
import { icon } from './icons.js'
import { circle, line, path, rect } from './svg-primitives.js'

/** A glyph another set drew without the `icon` class, drawn with it so the sidebar's 16px rule reaches it. */
function classed (build: () => SVGSVGElement): () => SVGSVGElement {
  return () => {
    const el = build()
    el.classList.add('icon')
    return el
  }
}

export function atSignIcon (): SVGSVGElement {
  return icon((el) => { el.append(circle(12, 12, 4), path('M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8', '2')) })
}

export function listOrderedIcon (): SVGSVGElement {
  return icon((el) => {
    el.append(path('M11 5h10', '2'), path('M11 12h10', '2'), path('M11 19h10', '2'), path('M4 4h1v5', '2'), path('M4 9h2', '2'),
      path('M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02', '2'))
  })
}

export function layoutDashboardIcon (): SVGSVGElement {
  return icon((el) => { el.append(rect(3, 3, 7, 9, 1), rect(14, 3, 7, 5, 1), rect(14, 12, 7, 9, 1), rect(3, 16, 7, 5, 1)) })
}

export function linkIcon (): SVGSVGElement {
  return icon((el) => {
    el.append(path('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', '2'), path('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71', '2'))
  })
}

export function creditCardIcon (): SVGSVGElement {
  return icon((el) => { el.append(rect(2, 5, 20, 14, 2), line(2, 10, 22, 10)) })
}

export function badgeCheckIcon (): SVGSVGElement {
  return icon((el) => {
    el.append(path('M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z', '2'),
      path('m9 12 2 2 4-4', '2'))
  })
}

export function keyRoundIcon (): SVGSVGElement {
  return icon((el) => {
    const dot = circle(16.5, 7.5, 0.5)
    dot.setAttribute('fill', 'currentColor')
    el.append(path('M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z', '2'), dot)
  })
}

export function coinsIcon (): SVGSVGElement {
  return icon((el) => {
    el.append(circle(8, 8, 6), path('M18.09 10.37A6 6 0 1 1 10.34 18', '2'), path('M7 6h1v4', '2'), path('m16.71 13.88.7.71-2.82 2.82', '2'))
  })
}

export function bookUserIcon (): SVGSVGElement {
  return icon((el) => {
    el.append(path('M15 13a3 3 0 1 0-6 0', '2'), path('M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20', '2'), circle(12, 8, 2))
  })
}

/** A chip with its pins: the language models that answer an AI agent or a site. */
export function cpuIcon (): SVGSVGElement {
  return icon((el) => {
    el.append(rect(4, 4, 16, 16, 2), rect(9, 9, 6, 6, 1), path('M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2', '2'))
  })
}

export function libraryIcon (): SVGSVGElement {
  return icon((el) => { el.append(path('m16 6 4 14', '2'), path('M12 6v14', '2'), path('M8 8v12', '2'), path('M4 4v16', '2')) })
}

/** The three squares joined by a bar: a network, and Settings' mark for the section that holds them all. */
export const networkTreeIcon: () => SVGSVGElement = classed(networkIcon)

/** A shield with a tick: the verdict of a Web3 Score provider. */
export const shieldTickIcon: () => SVGSVGElement = classed(shieldCheckIcon)

/** The globe: the address schemes a protocol integration opens. */
export const protocolIcon: () => SVGSVGElement = classed(globeIcon)

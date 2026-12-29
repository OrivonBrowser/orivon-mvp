// The glyphs an integration's page draws that no shared set has: the brackets of a code, drawn on the shared primitives like every icon of these pages.
import { icon } from '../../shared/icons.js'
import { path } from '../../shared/svg-primitives.js'

/** Two angle brackets, for the codes an integration answers. Path data hand-ported from lucide's `code` (ISC licence, https://lucide.dev). */
export function codeBracketsIcon (): SVGSVGElement {
  return icon((el) => { el.append(path('M8 8 3 12l5 4', '2'), path('m16 8 5 4-5 4', '2')) })
}

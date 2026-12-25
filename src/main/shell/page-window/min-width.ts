// The narrowest a page window can be made for the site it shows: the site's own name, the security shield and the
// window's own buttons side by side. No Electron import.
import { registrableDomain } from '../../privacy/site-of.js'
import { MIN_PAGE_WINDOW_WIDTH } from './features.js'

/** The room the system's window buttons take beside the bar (styles/page-window.css). */
const BUTTONS_WIDTH: Partial<Record<NodeJS.Platform, number>> = { darwin: 88 }
const BUTTONS_WIDTH_ELSEWHERE = 138
/** The shield, the bar's own padding, the pill's edges and the "not secure" mark. */
const BAR_CHROME_WIDTH = 100
/** Drawn widths at the bar's 13px, rounded up: the widest letters, and every other character. */
const WIDE_CHARACTER = 12
const CHARACTER = 8.5

/** The smallest width for a page window showing `url`. */
export function pageWindowMinWidth (url: string, platform: NodeJS.Platform): number {
  // The ellipsis that stands for what is left out, then the site's own name.
  const name = `…${registrableDomain(url) ?? ''}`
  const drawn = [...name].reduce((sum, character) => sum + ('mw@…'.includes(character) ? WIDE_CHARACTER : CHARACTER), 0)
  return Math.max(MIN_PAGE_WINDOW_WIDTH, Math.ceil((BUTTONS_WIDTH[platform] ?? BUTTONS_WIDTH_ELSEWHERE) + BAR_CHROME_WIDTH + drawn))
}

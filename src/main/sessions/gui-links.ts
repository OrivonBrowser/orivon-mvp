// The one door a web page has into the browser's own pages: `orvint://GUI/<package.name>` opens the GUI page of that
// package, and nothing else under `orvint` does anything. The link is the page's request, so it opens only for a press of
// the person (the input the browser process itself saw in that tab, never a script's `dispatchEvent`), once for each
// press, and carries nothing to the page but the package name. A refused link leaves one line for the report. No
// `electron` import: the tab, the press and the opening are given.
import { parseOrvintLink } from '../../protocols/links/orvint.js'

export interface GuiLinkDeps<T extends object> {
  /** Whether the person's own press in `tab` is recent and unspent. A read: it spends nothing. */
  readonly fresh: (tab: T) => boolean
  /** Spends the press, and returns what gives it back when the page could not be opened. */
  readonly spend: (tab: T) => () => void
  /** Opens the GUI page of the package called `name` in front, beside `tab`. */
  readonly open: (name: string, tab: T) => void
  /** The line the report holds. */
  readonly log: (line: string) => void
}

/** How many refusals of one page are told before the rest are only counted: a page that fires links in a loop must not fill the log. */
export const LOGGED_REFUSALS_PER_ORIGIN = 3
const MAX_PAGES_COUNTED = 200
const QUOTED_LINK_LENGTH = 80

/**
 * What the shell calls for a link of the `orvint` scheme a page followed or opened: the tab it came from, the link as the browser read it
 * and the origin of the page, or null when the page has none. True only when the page of a package was opened.
 */
export type GuiLink<T extends object> = (tab: T, url: string, from: string | null) => boolean

export function createGuiLinks<T extends object> (deps: GuiLinkDeps<T>): GuiLink<T> {
  const refusals = new Map<string, number>()

  function refused (url: string, from: string | null, reason: string): false {
    const page = from ?? ''
    if (refusals.size >= MAX_PAGES_COUNTED && !refusals.has(page)) refusals.clear()
    const count = (refusals.get(page) ?? 0) + 1
    refusals.set(page, count)
    // The link is the page's own text: quoted, so it cannot add a line of its own, and cut.
    if (count <= LOGGED_REFUSALS_PER_ORIGIN) deps.log(`[links] refused ${JSON.stringify(url.slice(0, QUOTED_LINK_LENGTH))} from ${from ?? 'a page with no web origin'}: ${reason}`)
    else if (count === LOGGED_REFUSALS_PER_ORIGIN + 1) deps.log(`[links] no more refused orvint links from ${from ?? 'a page with no web origin'} are told`)
    return false
  }

  return (tab, url, from) => {
    const read = parseOrvintLink(url)
    if (!read.ok) return refused(url, from, read.reason)
    if (from === null) return refused(url, from, 'the page has no web origin to name')
    if (!deps.fresh(tab)) return refused(url, from, 'no press of the person came first, so a page cannot open one of the browser\'s pages by itself')
    const giveBack = deps.spend(tab)
    try {
      deps.open(read.value.name, tab)
      return true
    } catch (error) {
      giveBack()
      deps.log(`[links] could not open the page of ${read.value.name}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }
}

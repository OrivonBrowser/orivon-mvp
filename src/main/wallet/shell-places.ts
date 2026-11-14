// What the wallet asks of the shell's windows: the web contents behind a call, what the person's Web3 Score says of the site
// that asks, and a word to the person on the tab a link came from. The only file of the wallet's calls that touches `electron`,
// so the rest runs under plain vitest.
import { webContents } from 'electron'
import type { WebContents } from 'electron'
import { callerKeyFromSenderFrame } from '../../broker/policy/origin.js'
import { isScoreLevel } from '../../trust/website-level.js'
import { parseInternalUrl } from '../pages/internal-pages.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { PlaceDeps, SiteScore } from './asking-place.js'
import { noticeQuestion } from './bitcoin-link-plan.js'
import type { LinkNotice } from './bitcoin-link-plan.js'
import { OWN_SEND_ORIGIN } from './send-book.js'

/**
 * Whether the top frame of `live` shows the wallet's own page, from the address main committed to the frame and nothing the page said. The wallet's page has
 * no site origin, which is all `callerKeyFromSenderFrame` knows, so the own send's tab is asked about by its address.
 */
function showsWalletPage (live: WebContents): boolean {
  try {
    return parseInternalUrl(live.mainFrame.url)?.page === 'wallet'
  } catch {
    return false
  }
}

/** How long the sheet waits for the site's score: after it, the site reads as not rated, and the sheet shows. */
export const SITE_SCORE_WAIT_MS = 1500

/** `read`, or `fallback` when it has not answered in `ms`. */
async function within<T> (read: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => { resolve(fallback) }, ms) })
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

export interface ShellPlaces {
  readonly places: PlaceDeps
  readonly siteScore: (contents: unknown, origin: string) => Promise<SiteScore>
  /** Tells the person something on the tab that holds `tab`, naming `origin` as the page it is about, with a Close; settles when they closed it, or the tab went. */
  readonly tell: (tab: unknown, origin: string, notice: LinkNotice) => Promise<void>
}

export function shellPlaces (windows: Pick<WindowRegistry, 'findTab'>): ShellPlaces {
  return {
    tell: async (tab, origin, notice) => {
      await askQuestion({ contents: tab as object }, noticeQuestion(origin, notice), { endOnNavigation: true })
    },
    places: {
      contentsById: (id) => webContents.fromId(id),
      stillOnContents: (contents, key) => {
        const live = contents as WebContents
        if (live.isDestroyed()) return false
        return key === OWN_SEND_ORIGIN ? showsWalletPage(live) : callerKeyFromSenderFrame(live.mainFrame) === key
      }
    },
    async siteScore (contents, origin) {
      const place = windows.findTab(contents as WebContents)
      const url = place?.window.tabs.getState().tabs.find((tab) => tab.id === place.tabId)?.url
      const trust = url === undefined ? null : await within(Promise.resolve(place?.window.siteTrustFor?.(url)), SITE_SCORE_WAIT_MS, null)
      if (trust === null || trust === undefined || new URL(url ?? origin).origin !== origin) return { level: null }
      const level = trust.level.level
      return { level: isScoreLevel(level) ? level : null, ...(trust.judged.status === 'judged' ? { provider: trust.judged.provider.name } : {}), ...(trust.look === undefined ? {} : { look: trust.look }) }
    }
  }
}

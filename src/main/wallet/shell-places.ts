// What the wallet asks of the shell's windows: the web contents behind a call, what the person's Web3 Score says of the site
// that asks, and a word to the person on the tab a link came from. The only file of the wallet's calls that touches `electron`,
// so the rest runs under plain vitest.
import { webContents } from 'electron'
import type { WebContents } from 'electron'
import { callerKeyFromSenderFrame } from '../../broker/policy/origin.js'
import { isScoreLevel } from '../../trust/website-level.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import type { PlaceDeps, SiteScore } from './asking-place.js'
import { isOwnSendRoot } from './own-send-origin.js'
import { showsWalletPage } from './shows-wallet-page.js'

/** What the person is told instead of being asked about a link. */
export interface LinkNotice {
  readonly title: string
  readonly message: string
}

/** The question that tells the person `notice` about the page `origin`, with one button that closes it. */
export function noticeQuestion (origin: string, notice: LinkNotice): QuestionSpec {
  return { kind: 'notice', origin, title: notice.title, message: notice.message, buttons: ['Close'], cancelId: 0 }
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
        return isOwnSendRoot(key) ? showsWalletPage(live) : callerKeyFromSenderFrame(live.mainFrame) === key
      },
      inFront: (contents) => {
        const place = windows.findTab(contents as WebContents)
        return place === null || place.window.tabs.getState().activeTabId === place.tabId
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

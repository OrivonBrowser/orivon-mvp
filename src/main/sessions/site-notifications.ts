// When a site may show notifications. Only the person decides: a page's
// Notification.requestPermission() reaches the REQUEST handler, which asks
// them the first time and remembers "allow" or "block" per origin. The CHECK
// handler answers Notification.permission, the Permissions API and each
// notification the page tries to show, from that remembered answer alone.
// An app (a site with a manifest) is asked like any website: a notification is
// no grant of its manifest (ADR-0028).
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { NotificationDecision } from './notification-decisions.js'
import { committedPageOrigin } from './top-frame-origin.js'
import { tabPromptState, type PromptingTab } from './tab-prompts.js'

/** What a page reads as `Notification.permission`: `default` while the person would still be asked. */
export type NotificationState = 'granted' | 'denied' | 'default'

/** "dismiss" is closing the question without choosing: no decision. */
export type NotificationAnswer = NotificationDecision | 'dismiss'

export interface SiteNotificationDeps<W, T extends PromptingTab = PromptingTab> {
  decisions: {
    get: (origin: string) => NotificationDecision | undefined
    set: (origin: string, decision: NotificationDecision) => void
  }
  /** The window the tab is on screen in, or undefined for a background tab. */
  windowShowing: (tab: PromptingTab) => W | undefined
  ask: (window: W, origin: string, tab: T) => Promise<NotificationAnswer>
  /** `sites.notifications` is `block`: a site with no answer of its own is refused without being asked. */
  blockedByDefault?: () => boolean
}

export interface SiteNotifications<T extends PromptingTab = PromptingTab> {
  request: (tab: T & Pick<WebContents, 'isDestroyed' | 'mainFrame'>, details: { requestingUrl?: string | undefined, isMainFrame?: boolean | undefined }) => Promise<boolean>
  check: (requestingOrigin: string, embeddingOrigin: string | undefined) => boolean
  /** For the page's own reading, which Electron's boolean check cannot give. Asks nothing and stores nothing. */
  state: (origin: string) => NotificationState
}

export function createSiteNotifications<W, T extends PromptingTab = PromptingTab> (deps: SiteNotificationDeps<W, T>): SiteNotifications<T> {
  const allowed = (origin: string | null): boolean => origin !== null && deps.decisions.get(origin) === 'allow'

  return {
    async request (tab, details) {
      const origin = originFromUrl(details.requestingUrl ?? '')
      if (origin === null) return false
      // A frame never asks: the question names the page's own site, and a
      // frame from anywhere else would borrow it.
      if (details.isMainFrame !== true) return origin === committedPageOrigin(tab) && allowed(origin)

      const decided = deps.decisions.get(origin)
      if (decided !== undefined) return decided === 'allow'

      if (deps.blockedByDefault?.() === true) return false

      // The question names the site of the page in the tab, so it is asked only while that is the page asking.
      if (committedPageOrigin(tab) !== origin) return false

      const state = tabPromptState(tab)
      if (state.prompting || state.notificationsDismissed) return false
      const window = deps.windowShowing(tab)
      if (window === undefined) return false

      state.prompting = true
      const loads = state.loads
      let answer: NotificationAnswer
      try {
        answer = await deps.ask(window, origin, tab)
      } catch {
        answer = 'dismiss'
      } finally {
        state.prompting = false
      }
      // The page was replaced while the question was open: the answer is about a page that is gone.
      if (state.loads !== loads) return false
      if (answer === 'dismiss') {
        state.notificationsDismissed = true
        return false
      }
      deps.decisions.set(origin, answer)
      return answer === 'allow'
    },

    check (requestingOrigin, embeddingOrigin) {
      const origin = originFromUrl(requestingOrigin)
      if (embeddingOrigin !== undefined && originFromUrl(embeddingOrigin) !== origin) return false
      return allowed(origin)
    },

    state (pageOrigin) {
      const origin = originFromUrl(pageOrigin)
      if (origin === null) return 'denied'
      const decided = deps.decisions.get(origin)
      if (decided !== undefined) return decided === 'allow' ? 'granted' : 'denied'
      return deps.blockedByDefault?.() === true ? 'denied' : 'default'
    }
  }
}

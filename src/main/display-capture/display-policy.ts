// Whether a page may be shown the picker at all (ADR-0055, ADR-0133). The person's block, stored for the site or set
// as the default, refuses any page. A page whose manifest declares `media.screen` needs that grant; any other needs
// none, since the picker is its consent. Nothing here remembers an allow.
import type { WebContents } from 'electron'
import type { AppMediaGrants } from './types.js'

export interface DisplayPolicyDeps {
  /** A registered app's origin, held grants or not. */
  isApp: (origin: string) => boolean
  /** The manifest declares `media.screen`, or the origin holds it. */
  declaresScreen: (origin: string) => boolean
  /** `sites.screenShare` is `block`. */
  blockedByDefault: () => boolean
  /** The site's stored answer is `block`. */
  storedBlock: (origin: string) => boolean
  /** Tells the address bar's chip that this page's screen sharing was blocked. */
  noteBlocked: (tab: WebContents, origin: string) => void
  appGrants: AppMediaGrants
}

export interface DisplayPolicy {
  /** A registered app's origin: the picker names the app. */
  isApp: (origin: string) => boolean
  /** The synchronous answer for the permission check, which can never ask: true where the page may ask. */
  mayAsk: (origin: string) => boolean
  /** Whether the picker is shown to this page now; an app that declared the kind and holds no grant is asked. */
  decide: (tab: WebContents, origin: string) => Promise<boolean>
}

export function createDisplayPolicy (deps: DisplayPolicyDeps): DisplayPolicy {
  const blockedByPerson = (origin: string): boolean => deps.blockedByDefault() || deps.storedBlock(origin)
  return {
    isApp: deps.isApp,
    mayAsk: (origin) => !blockedByPerson(origin) && (deps.declaresScreen(origin) ? deps.appGrants.held(origin, 'media.screen') : true),
    async decide (tab, origin) {
      if (blockedByPerson(origin)) {
        deps.noteBlocked(tab, origin)
        return false
      }
      return deps.declaresScreen(origin) ? await deps.appGrants.request(tab, origin, 'media.screen') : true
    }
  }
}

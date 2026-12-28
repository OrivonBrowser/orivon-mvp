// The three sessions of Orivon's own that carry what the computer's proxy setting says, none with a page in it: `orivon-system-proxy`
// answers which proxy the computer's setting gives a URL (T20, the relay and the fronts read it) and never follows a tunnel; `orivon-system-mirror` carries
// Orivon's own direct requests and the name lookups about a website set to off, following whatever the controller gives the sessions
// that follow the computer; `orivon-system-check` is where the mirror tries a copy before any session takes it. Where the start names
// a proxy, Chromium lets it outrank the computer's setting, so the question session is set to that proxy and describes it, never the
// computer's. Made when first asked for. Tied to Electron through the sessions it is handed.

import type { Session } from 'electron'
import { quietSession } from './name-relay/quiet-session.js'
import { markFollowsSystem, markOwnProxy } from './own-proxy.js'
import { trackProxySet } from './proxy-answers.js'
import type { SystemProxyConfig } from './system-follow.js'

export interface SystemSessionsDeps {
  readonly makeSession: (partition: string) => Session
  /** The proxy the start names, which the question session is set to in place of `{ mode: 'system' }`. */
  readonly startProxy: SystemProxyConfig | undefined
  /** Sets `made` to the config the sessions that follow the computer have, now and at every change; rejects when its first set fails. */
  readonly follow: (made: Session) => Promise<void>
}

export interface SystemSessions {
  /** The session that only answers which proxy the computer's setting (or the start's proxy) gives a URL. */
  readonly proxy: () => Session
  /** Orivon's own direct requests go through it. */
  readonly mirror: () => Session
  /** Where a copy of the setting is tried. */
  readonly check: () => Session
  /** Settles when the mirror session took its first config, once it exists. */
  readonly mirrorSet: () => Promise<void>
}

export function createSystemSessions (deps: SystemSessionsDeps): SystemSessions {
  const own = (partition: string): Session => {
    const made = quietSession(deps.makeSession(partition))
    markOwnProxy(made)
    markFollowsSystem(made)
    return made
  }
  let proxy: Session | undefined
  let mirror: Session | undefined
  let check: Session | undefined
  let mirrorSet: Promise<void> = Promise.resolve()
  return {
    proxy: () => {
      if (proxy === undefined) {
        const made = own('orivon-system-proxy')
        proxy = made
        const config: SystemProxyConfig = deps.startProxy ?? { mode: 'system' }
        trackProxySet(made, async () => { await made.setProxy(config) }, undefined, config).catch((error: unknown) => { console.error('[route] could not put the system-proxy session on the system\'s proxy:', error) })
      }
      return proxy
    },
    mirror: () => {
      if (mirror === undefined) {
        const made = own('orivon-system-mirror')
        mirror = made
        mirrorSet = deps.follow(made).catch((error: unknown) => { console.error('[route] could not put the system-mirror session on the system\'s proxy:', error) })
      }
      return mirror
    },
    check: () => {
      check ??= own('orivon-system-check')
      return check
    },
    mirrorSet: async () => { await mirrorSet }
  }
}

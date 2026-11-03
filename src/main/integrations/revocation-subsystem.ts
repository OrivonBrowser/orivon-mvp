// Starts the daily fetch of the revocation list for a normal window, and hands a newer list to the registry. A private session
// fetches nothing: it runs on the newer of the build's list and the copy of the profile's it was given. Must be listed after
// integrationsSubsystem and standardsSubsystem.
import { netFetchJson } from '../browsing/score-provider-client.js'
import type { Subsystem } from '../registry.js'
import { startRevocationFeed } from './revocation-feed.js'
import type { RevocationFeed } from './revocation-feed.js'
import { revocationSource } from './revocation-test-seam.js'
import { uninstallRevokedStandards } from './revoked-standards.js'

export function createRevocationSubsystem (start: typeof startRevocationFeed = startRevocationFeed): Subsystem {
  let feed: RevocationFeed | undefined
  return {
    name: 'revocations',
    afterReady: (ctx) => {
      const { integrations } = ctx
      const source = revocationSource()
      if (ctx.privateSession || integrations === undefined || source === undefined) return
      feed = start({
        userData: ctx.app.getPath('userData'),
        ...source,
        fetchJson: async (url) => await netFetchJson(url),
        integrations,
        // The live registry answers a code at once, so a standard Orivon turned off stops being answerable now, not at the next start.
        onTaken: () => {
          if (ctx.standards !== undefined) uninstallRevokedStandards({ integrations, registry: ctx.standards.registry })
          // An extension a site carries runs in the browser itself, so it is switched off now as well, not at the next start.
          ctx.extensions?.turnOffRevoked().catch((error: unknown) => { console.error('[revocations] switching off the extensions the list names failed:', error) })
        }
      })
    },
    beforeQuit: async () => { feed?.stop() }
  }
}

export const revocationSubsystem: Subsystem = createRevocationSubsystem()

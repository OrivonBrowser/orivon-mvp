// Starts the daily fetch of the revocation list for a normal window, and hands a newer list to the registry. A private session
// fetches nothing: it runs on the newer of the build's list and the copy of the profile's it was given. Must be listed after
// integrationsSubsystem and standardsSubsystem.
import { netFetchJson } from '../browsing/score-provider-client.js'
import type { Subsystem } from '../registry.js'
import { REVOCATION_ADDRESS, startRevocationFeed } from './revocation-feed.js'
import type { RevocationFeed } from './revocation-feed.js'
import { revocationSource } from './revocation-test-seam.js'
import { uninstallRevokedStandards } from './revoked-standards.js'

/** Whether the verifier proved where the name at `url` points. The address a test build is told of is on this computer and has no name. */
async function provenByVerifier (url: string): Promise<boolean> {
  if (url !== REVOCATION_ADDRESS) return true
  const { verifierContentAddress } = await import('../verifier/verifier-subsystem.js')
  return (await verifierContentAddress(new URL(url).origin))?.pointersVerified === true
}

export function createRevocationSubsystem (start: typeof startRevocationFeed = startRevocationFeed, proven: (url: string) => Promise<boolean> = provenByVerifier): Subsystem {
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
        proven,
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

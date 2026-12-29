// Starts the daily fetch of the revocation list for a normal window, and hands a newer list to the registry. A private session
// fetches nothing: it runs on the newer of the build's list and the copy of the profile's it was given. Must be listed after
// integrationsSubsystem and standardsSubsystem.
import { netFetchJson } from '../browsing/score-provider-client.js'
import type { IsOwn } from '../../integrations/claim-order.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Subsystem } from '../registry.js'
import type { NameEvidence } from '../verifier/name-evidence.js'
import type { IntegrationsService } from './integrations-service.js'
import { REVOCATION_ADDRESS, startRevocationFeed } from './revocation-feed.js'
import type { RevocationFeed } from './revocation-feed.js'
import { revocationSource } from './revocation-test-seam.js'
import { uninstallRevokedStandards } from './revoked-standards.js'

/**
 * Whether where the name points was proven, and its content checked, by nothing but what came with the browser. "Proven" and "checked" are the word of the integration that
 * answered, and an installed one could vouch for a list that lifts its own entry. A resolver that names no node it read through answered from its own cache, so every running node of the
 * codes it reads through is held to the same. A name may hold a key in place of the content: the key's record is signed by that key, and the reader that checks the signature is held to the same too.
 */
export function provenByShipped (evidence: Pick<NameEvidence, 'nameProven' | 'keyProven' | 'resolvedBy' | 'provedBy' | 'readBy' | 'readersUnnamed' | 'loadedFrom'> | undefined, entries: readonly IntegrationEntry[], own: IsOwn): boolean {
  if (evidence === undefined) return false
  const { resolvedBy, provedBy = [], loadedFrom, readBy } = evidence
  if (!evidence.nameProven && (evidence.keyProven !== true || readBy === undefined)) return false
  const vouching = [resolvedBy, ...provedBy, loadedFrom?.checkedBy, readBy].flatMap((who) => who === undefined ? [] : [who.row])
  if (!vouching.every((row) => entries.some((entry) => entry.id === row && own(entry)))) return false
  if (evidence.readersUnnamed !== true) return true
  const read = new Set(entries.find((entry) => entry.id === resolvedBy?.row)?.declaration?.uses?.map((use) => use.code))
  return entries.every((entry) => entry.type !== 'network-node' || entry.state !== 'on' || own(entry) || !servesAny(entry, read))
}

/** Whether a node answers one of `codes`, or a code one of them is a profile of (`ETH_NET_0_1_READONLY` of `ETH_NET_0_1`). */
const servesAny = (entry: IntegrationEntry, codes: ReadonlySet<string>): boolean => {
  const served = entry.declaration?.type === 'network-node' ? entry.declaration.codes : [entry.key]
  return [...codes].some((code) => served.some((each) => code === each || code.startsWith(`${each}_`)))
}

/** `provenByShipped` for the name at `url`, read now. The address a test build is told of is on this computer and has no name. */
async function provenByVerifier (url: string, integrations: Pick<IntegrationsService, 'entries' | 'own'>): Promise<boolean> {
  if (url !== REVOCATION_ADDRESS) return true
  const { verifierContentAddress, verifierNameEvidence } = await import('../verifier/verifier-subsystem.js')
  const { origin } = new URL(url)
  // The first call has the name mounted, and says no for a chain with an unproven hop; the evidence then says who vouched for it. A key is unproven there for resting on its reader's word, which the evidence names.
  const address = await verifierContentAddress(origin)
  if (address === undefined || (!address.pointersVerified && address.via !== 'key')) return false
  return provenByShipped(await verifierNameEvidence(origin, null, false), integrations.entries(), integrations.own)
}

export function createRevocationSubsystem (start: typeof startRevocationFeed = startRevocationFeed, proven: typeof provenByVerifier = provenByVerifier): Subsystem {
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
        proven: async (url) => await proven(url, integrations),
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

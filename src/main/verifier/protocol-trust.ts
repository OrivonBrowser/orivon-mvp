// How well rated the integration behind a claimed scheme is, and so whether it lowers the pages it serves. A protocol row serves bytes nobody
// checked, so the integration is the page's source: unjudged it lends Level 2, judged it lends its level, judged Web3 it caps nothing. A row
// Orivon ships and one a site brought are one case: a row is only named to the providers differently (`protocolRowOf`). Tied to the main process
// through the registries and the grants it reads; the address table and the Web3 Score client come in.
import { sourceCapBinds } from '../../trust/website-level.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { ClaimSource } from './namespace-claims.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import { sourceCapFrom } from '../browsing/site-trust.js'
import { identityOfEntry } from '../integrations/integration-verdicts.js'
import { claimedPageOf } from './claimed-page.js'
import { protocolEntryOf } from './scheme-claims.js'
import { ratingOfIdentity, settledRating } from './source-level.js'
import type { ProtocolRowOf } from './source-level.js'

/**
 * The integration behind the handle of a claimed scheme, and what its verdict is filed under: `{kind: 'builtin', rowId}` for a row Orivon ships, the
 * bundle the person's install pinned for an installed one, the file for one a carrier brought. The one place that says it, so that a page loaded
 * through the row and the integration's own row in Settings are judged by the same verdict.
 */
export function protocolRowsOf (sources: readonly ClaimSource[], grantOf: (principal: Principal) => IntegrationGrant | undefined): ProtocolRowOf {
  return (handle) => {
    const scheme = BUILTIN_ADDRESSES.claimedSchemes().find((claim) => claim.by.row === handle)?.scheme
    if (scheme === undefined) return undefined
    const entry = protocolEntryOf(sources, handle, scheme)
    return { identity: entry === undefined ? undefined : identityOfEntry(entry, grantOf) }
  }
}

/** The registry of integrations as the rows of a claimed scheme read it: its rows, its revocations and the grants the person gave. */
interface RegistryOfIntegrations extends ClaimSource {
  readonly grants: { readonly get: (principal: Principal) => IntegrationGrant | undefined }
}

/** `protocolRowsOf` for the registry the app context holds, read at each use because the registry is published after the windows' services are made. */
export function protocolRowsOfContext (ctx: { readonly integrations: RegistryOfIntegrations | undefined }): ProtocolRowOf {
  return (handle) => ctx.integrations === undefined ? undefined : protocolRowsOf([ctx.integrations], (principal) => ctx.integrations?.grants.get(principal))(handle)
}

type Scores = Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationPending'>

export interface ProtocolCap {
  /**
   * Whether the integration behind the claimed scheme `origin` is a page of lowers what the page shows, as the providers last settled it: true unless it is
   * judged Web3. Undefined for an origin that is no page of a claimed scheme. Asks no one, so the stamp of a request can read it.
   */
  readonly bindsAt: (origin: string) => boolean | undefined
  /** Asks the providers for the verdict on that integration, waiting for at most `waitMs`, so that `bindsAt` reads what they say. Never throws. */
  readonly settle: (origin: string, waitMs: number) => Promise<void>
}

export function createProtocolCap (protocolRowOf: ProtocolRowOf, scores: Scores | undefined, addresses: Pick<ProtocolAddresses, 'integrationHost'> = BUILTIN_ADDRESSES): ProtocolCap {
  const claimOf = (origin: string): SchemeClaim | undefined => {
    if (!URL.canParse(origin)) return undefined
    const url = new URL(origin)
    return url.protocol === 'https:' && url.port === '' ? claimedPageOf(url.hostname, addresses)?.claim : undefined
  }
  return {
    bindsAt (origin) {
      const claim = claimOf(origin)
      return claim === undefined ? undefined : sourceCapBinds(sourceCapFrom(claim.by.name, settledRating(scores, protocolRowOf(claim.by.row)?.identity)))
    },
    async settle (origin, waitMs) {
      const claim = claimOf(origin)
      if (claim === undefined) return
      await ratingOfIdentity(scores, protocolRowOf(claim.by.row)?.identity, waitMs).catch(() => undefined)
    }
  }
}

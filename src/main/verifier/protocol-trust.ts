// How well rated the integration behind a claimed scheme is, and so whether it lowers the pages it serves. A protocol row serves bytes nobody
// checked, so the integration is the page's source: unjudged it lends Level 2, judged it lends its level, judged Web3 it caps nothing. A row
// Orivon ships and one a site brought are one case: both are named to the providers by the code they run (`protocolRowOf`). Tied to the main process
// through the registries and the grants it reads; the address table and the Web3 Score client come in.
import { sourceCapBinds } from '../../trust/website-level.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { ProtocolScopes } from '../../integrations/protocol-scopes.js'
import { identityOfInstalled } from '../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../trust/integration-subject.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { ClaimSource } from './claim-source.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import { sourceCapFrom } from '../browsing/site-trust.js'
import { identityOfEntry } from '../integrations/integration-verdicts.js'
import type { OnTheFly } from '../integrations/on-the-fly.js'
import { claimedPageOf } from './claimed-page.js'
import { declaredRowReaderOf, protocolEntryOf } from './scheme-claims.js'
import { protocolScopes } from './protocol-scopes-store.js'
import { ratingOfIdentity, settledRating } from './source-level.js'
import type { ProtocolRowOf } from './source-level.js'

/** What names the integration of a scope a site serves a scheme with on the fly (`scopedIdentityOf`), or nothing when the handle is no live scope's. */
export type ScopedIdentityOf = (handle: string) => IntegrationIdentity | undefined

/**
 * The integration behind the handle of a claimed scheme or of a row a protocol brought, and what its verdict is filed under: the bundle the person's install pinned for an installed one, the
 * bundle the build pinned for a row Orivon ships that runs files (the web3:// row among them), the row's id for a built-in with no code of its own, the
 * file for one a carrier brought, and for the scope of a site's own integration (`scoped`) what an installed copy of the same declaration, from the same
 * bundle, is filed under. The one place that says it, so that a page loaded through the row and the integration's own row in Settings are judged by
 * the same verdict.
 */
export function protocolRowsOf (sources: readonly ClaimSource[], grantOf: (principal: Principal) => IntegrationGrant | undefined, scoped?: ScopedIdentityOf): ProtocolRowOf {
  return (handle) => {
    // A row a protocol brought loads through that protocol: a page it served is as rated as the integration that read it, under the identity of the integration's own row.
    const reader = declaredRowReaderOf(sources, handle)
    if (reader !== undefined) return { identity: identityOfEntry(reader, grantOf) }
    const scheme = BUILTIN_ADDRESSES.claimedSchemes().find((claim) => claim.by.row === handle)?.scheme
    if (scheme === undefined) return undefined
    const entry = protocolEntryOf(sources, handle, scheme)
    return { identity: entry === undefined ? scoped?.(handle) : identityOfEntry(entry, grantOf) }
  }
}

/**
 * The identity of the integration a live scope serves its scheme with. The site's own copy is the same integration as an installed one of the declaration the
 * person chose: its principal is the installed principal, and it is filed under the bundle its site's files were pinned as when its host was prepared. With no
 * host prepared there is no bundle to name, so it is filed under nothing and counts as unrated, never under its declaration alone, which names no code.
 */
export function scopedIdentityOf (scopes: Pick<ProtocolScopes, 'live'>, onTheFly: Pick<OnTheFly, 'runningOf' | 'hostSpecOf'> | undefined): ScopedIdentityOf {
  return (handle) => {
    const scope = scopes.live().find((live) => live.handle === handle)
    const principal = scope === undefined ? null : integrationPrincipal(scope.origin, scope.declarationId)
    if (scope === undefined || principal === null || onTheFly === undefined) return undefined
    const running = onTheFly.runningOf(principal)
    const bundleHash = onTheFly.hostSpecOf(principal)?.source.bundleHash
    if (running === undefined || bundleHash === undefined) return undefined
    return identityOfInstalled({ type: 'protocol', declarationId: scope.declarationId, declarationHash: running.declarationHash, bundleHash, fileHash: undefined, codeless: false })
  }
}

/** The registry of integrations as the rows of a claimed scheme read it: its rows, its revocations and the grants the person gave. */
type RegistryOfIntegrations = ClaimSource & { readonly grants: NonNullable<ClaimSource['grants']> }

/** `protocolRowsOf` for the registry and the on-the-fly integrations the app context holds, read at each use because they are published after the windows' services are made. */
export function protocolRowsOfContext (ctx: { readonly integrations: RegistryOfIntegrations | undefined, readonly onTheFly?: OnTheFly | undefined }): ProtocolRowOf {
  return (handle) => ctx.integrations === undefined ? undefined : protocolRowsOf([ctx.integrations], (principal) => ctx.integrations?.grants.get(principal), scopedIdentityOf(protocolScopes, ctx.onTheFly))(handle)
}

type Scores = Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationPending'>

export interface ProtocolCap {
  /**
   * Whether the integration behind the claimed scheme `origin` is a page of lowers what the page shows, as the providers last settled it: true unless it is
   * judged Web3. `row` names the integration a page was served by, which is not the scheme's now when the person switched rows or it was served before one did;
   * a row no claim names any more counts as one nobody rates. Undefined for an origin that is no page of a claimed scheme. Asks no one, so the stamp of a request can read it.
   */
  readonly bindsAt: (origin: string, row?: string) => boolean | undefined
  /** Asks the providers for the verdict on that integration, waiting for at most `waitMs`, so that `bindsAt` reads what they say. Never throws. */
  readonly settle: (origin: string, waitMs: number, row?: string) => Promise<void>
}

export function createProtocolCap (protocolRowOf: ProtocolRowOf, scores: Scores | undefined, addresses: Pick<ProtocolAddresses, 'integrationHost'> = BUILTIN_ADDRESSES): ProtocolCap {
  const claimOf = (origin: string): SchemeClaim | undefined => {
    if (!URL.canParse(origin)) return undefined
    const url = new URL(origin)
    return url.protocol === 'https:' && url.port === '' ? claimedPageOf(url.hostname, addresses)?.claim : undefined
  }
  return {
    bindsAt (origin, row) {
      const claim = claimOf(origin)
      return claim === undefined ? undefined : sourceCapBinds(sourceCapFrom(claim.by.name, settledRating(scores, protocolRowOf(row ?? claim.by.row)?.identity)))
    },
    async settle (origin, waitMs, row) {
      const claim = claimOf(origin)
      if (claim === undefined) return
      await ratingOfIdentity(scores, protocolRowOf(row ?? claim.by.row)?.identity, waitMs).catch(() => undefined)
    }
  }
}

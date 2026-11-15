// How well rated the source behind a row of the load order is: the integration that brought it is judged like any other, by the Web3 Score
// providers the person has on. A page shows no more trust than its source has, so this is the cap on it.
import type { StandardsService } from '../standards/standards-service.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import type { SourceLevelFor, SourceRating } from '../browsing/site-trust.js'
import { isConnectionLevel } from '../standards/connection-levels.js'
import type { IntegrationIdentity } from '../../trust/integration-subject.js'
import { BUILTIN_ROW_IDS, loadEntryId } from '../../protocols/resolution/load-order.js'

/** What every id of a row Orivon ships begins with in the registry; an installed integration's id is an origin and a declaration. */
const REGISTRY_BUILTIN_PREFIX = 'builtin:'

type Scores = Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationPending'>

/**
 * The integration a claimed scheme's handle stands for, when it is one: `identity` is what its verdict is filed under, and is absent when nothing
 * names the row to a provider (`protocol-trust.ts`). Undefined for any other row.
 */
export type ProtocolRowOf = (handle: string) => { readonly identity: IntegrationIdentity | undefined } | undefined

/** The integration behind a row: its id, `<origin>#<declarationId>`, without the `@<record type>` a row takes when its declaration lists several. */
export function entryIdOfRow (row: string): string {
  const at = row.indexOf('@', Math.max(row.indexOf('#'), 0))
  return at < 0 ? row : row.slice(0, at)
}

/**
 * What the providers last settled about the integration filed under `identity`, and asks no one. While the first of them has yet to answer that is
 * nothing, and `pending`: it may overturn what a later one said, so the page is asked about again and not given the level of an unrated source.
 */
export function settledRating (scores: Pick<Scores, 'integrationKnown' | 'integrationPending'> | undefined, identity: IntegrationIdentity | undefined): SourceRating {
  if (scores === undefined || identity === undefined) return 'not rated'
  const known = scores.integrationKnown(identity)
  if (known === undefined) return scores.integrationPending(identity) ? 'pending' : 'not rated'
  return isConnectionLevel(known.level) ? { level: known.level, by: known.by } : 'not rated'
}

/** The rating of an integration a provider files under `identity`: asks for its verdict, waiting for at most `waitMs`, then answers what the providers settled. */
export async function ratingOfIdentity (scores: Scores | undefined, identity: IntegrationIdentity | undefined, waitMs: number): Promise<SourceRating> {
  if (scores === undefined || identity === undefined) return 'not rated'
  await scores.integrationFor(identity, waitMs)
  return settledRating(scores, identity)
}

export function sourceLevelOf (ctx: { readonly standards: Pick<StandardsService, 'connectionLevels'> | undefined }, scores: Scores | undefined, protocolRowOf?: ProtocolRowOf): SourceLevelFor {
  return async (row, waitMs) => {
    if ((BUILTIN_ROW_IDS as readonly string[]).includes(row)) return await ratingOfIdentity(scores, { kind: 'builtin', rowId: loadEntryId(row) }, waitMs)
    // Any other row Orivon ships is the id of its own registry row: the host's own ENS resolver, a standard.
    if (row.startsWith(REGISTRY_BUILTIN_PREFIX)) return await ratingOfIdentity(scores, { kind: 'builtin', rowId: row }, waitMs)
    const protocol = protocolRowOf?.(row)
    if (protocol !== undefined) return await ratingOfIdentity(scores, protocol.identity, waitMs)
    const levels = ctx.standards?.connectionLevels
    if (levels === undefined) return 'not rated'
    const entryId = entryIdOfRow(row)
    const rating = await levels.refresh(entryId, waitMs)
    // Nothing yet from a provider that has yet to answer is not the same as nothing from one that did.
    return rating === 'not rated' && levels.pending(entryId) ? 'pending' : rating
  }
}

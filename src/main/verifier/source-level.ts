// How well rated the source behind a row of the load order is: the integration that brought it is judged like any other, by the Web3 Score
// providers the person has on. A page shows no more trust than its source has, so this is the cap on it.
import type { StandardsService } from '../standards/standards-service.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import type { SourceLevelFor } from '../browsing/site-trust.js'
import { isConnectionLevel } from '../standards/connection-levels.js'
import { BUILTIN_ROW_IDS, loadEntryId } from '../../protocols/resolution/load-order.js'

/** The integration behind a row: its id, `<origin>#<declarationId>`, without the `@<record type>` a row takes when its declaration lists several. */
export function entryIdOfRow (row: string): string {
  const at = row.indexOf('@', Math.max(row.indexOf('#'), 0))
  return at < 0 ? row : row.slice(0, at)
}

/**
 * The rating of an integration that has no pinned content to be looked up by, so a provider files it under its registry row: asks for its
 * verdict, then answers what the providers last settled. While the first of them has yet to answer that is nothing, and `pending`: it may overturn
 * what a later one said, so the page is asked about again and not given the level of an unrated source.
 */
async function ratingOfRow (scores: Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationPending'> | undefined, rowId: string, waitMs: number): ReturnType<SourceLevelFor> {
  if (scores === undefined) return 'not rated'
  const identity = { kind: 'builtin', rowId } as const
  await scores.integrationFor(identity, waitMs)
  const known = scores.integrationKnown(identity)
  if (known === undefined) return scores.integrationPending(identity) ? 'pending' : 'not rated'
  return isConnectionLevel(known.level) ? { level: known.level, by: known.by } : 'not rated'
}

export function sourceLevelOf (ctx: { readonly standards: Pick<StandardsService, 'connectionLevels'> | undefined }, scores: Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationPending'> | undefined): SourceLevelFor {
  return async (row, waitMs) => {
    if ((BUILTIN_ROW_IDS as readonly string[]).includes(row)) return await ratingOfRow(scores, loadEntryId(row), waitMs)
    const levels = ctx.standards?.connectionLevels
    return levels === undefined ? 'not rated' : await levels.refresh(entryIdOfRow(row), waitMs)
  }
}

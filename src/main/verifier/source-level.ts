// How well rated the source behind a row of the load order is: the integration that brought it is judged like any other, by the Web3 Score
// providers the person has on (`../standards/connection-levels.ts`). A page shows no more trust than its source has, so this is the cap on it.
import type { StandardsService } from '../standards/standards-service.js'
import type { SourceLevelFor } from '../browsing/site-trust.js'

/** The integration behind a row: its id, `<origin>#<declarationId>`, without the `@<record type>` a row takes when its declaration lists several. */
export function entryIdOfRow (row: string): string {
  const at = row.indexOf('@', Math.max(row.indexOf('#'), 0))
  return at < 0 ? row : row.slice(0, at)
}

export function sourceLevelOf (ctx: { readonly standards: Pick<StandardsService, 'connectionLevels'> | undefined }): SourceLevelFor {
  return async (row, waitMs) => {
    const levels = ctx.standards?.connectionLevels
    if (levels === undefined) return 'not rated'
    const entryId = entryIdOfRow(row)
    const rating = await levels.refresh(entryId, waitMs)
    // Nothing yet from a provider that has yet to answer is not the same as nothing from one that did.
    return rating === 'not rated' && levels.pending(entryId) ? 'pending' : rating
  }
}

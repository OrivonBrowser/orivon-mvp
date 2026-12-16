// How well rated the source behind a row of the load order is: the integration that brought it is judged like any other, by the Web3 Score
// providers the person has on. A page shows no more trust than its source has, so this is the cap on it.
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import type { SourceLevelFor, SourceRating } from '../browsing/site-trust.js'
import { identityOfEntry } from '../integrations/integration-verdicts.js'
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

/** The registry of integrations as a row is read in it: the rows, and what each installed one was accepted as. */
export interface RowRegistry {
  readonly entries: () => readonly IntegrationEntry[]
  readonly grants: { readonly get: (principal: Principal) => IntegrationGrant | undefined }
}

/** What a provider files the integration behind `row` under: the row's registry id for one Orivon ships, what its install pinned for an installed one, and nothing for a row the registry does not hold. */
function identityOfRow (registry: RowRegistry | undefined, row: string, protocolRowOf: ProtocolRowOf | undefined): IntegrationIdentity | undefined {
  if ((BUILTIN_ROW_IDS as readonly string[]).includes(row)) return { kind: 'builtin', rowId: loadEntryId(row) }
  // Any other row Orivon ships is the id of its own registry row: the host's own name resolver, a standard.
  if (row.startsWith(REGISTRY_BUILTIN_PREFIX)) return { kind: 'builtin', rowId: row }
  const protocol = protocolRowOf?.(row)
  if (protocol !== undefined) return protocol.identity
  const id = entryIdOfRow(row)
  for (const entry of registry?.entries() ?? []) {
    const identity = entry.id === id ? identityOfEntry(entry, (principal) => registry?.grants.get(principal)) : undefined
    if (identity !== undefined) return identity
  }
  return undefined
}

/** The rating of the integration behind each row of the load order or of a name resolver's choice: every row, shipped or installed, is judged on the `integration` subject, under its own identity. */
export function sourceLevelOf (ctx: { readonly integrations: RowRegistry | undefined }, scores: Scores | undefined, protocolRowOf?: ProtocolRowOf): SourceLevelFor {
  return async (row, waitMs) => await ratingOfIdentity(scores, identityOfRow(ctx.integrations, row, protocolRowOf), waitMs)
}

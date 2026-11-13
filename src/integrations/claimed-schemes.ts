// The address schemes the registry of integrations serves now: the protocol rows that are the active one of their scheme and are
// not turned off by the revocation list. Pure over the rows, so the address table, the page that lists link schemes and the
// check at install read the same answer.

import type { SchemeClaim } from '../protocols/scheme-claims.js'
import { isReservedOrigin } from './reserved-origin.js'
import { isReservedScheme } from './reserved.js'
import { activeFor } from './registry-model.js'
import type { IntegrationEntry } from './registry-model.js'

/** A claimed scheme and the registry row that answers it: `SchemeClaim` with the row's own id, before main makes a handle of it. */
export interface ClaimedScheme extends Omit<SchemeClaim, 'by'> {
  /** The id of the row of the registry. */
  readonly row: string
  readonly name: string
  /** The site that offered the row, as an address bar would show it; absent for a row whose files the browser carries, which no site offered. */
  readonly site?: string
}

/** The site that offered a row, or undefined when no site did: a row the browser's own files hold is served under a name no site can hold. */
export function offeringSite (entry: Pick<IntegrationEntry, 'origin'>): string | undefined {
  return entry.origin === undefined || isReservedOrigin(entry.origin) || !URL.canParse(entry.origin) ? undefined : new URL(entry.origin).host
}

/**
 * What a list of rows calls `entry`: its name, and with the site that offered it when another row of its type and key has the same name, so that no
 * two rows of one list read the same. A name is the integration's own choice, so a site's row can carry the one the browser's own row has.
 */
export function listedName (entry: IntegrationEntry, entries: readonly IntegrationEntry[]): string {
  const site = offeringSite(entry)
  const shared = entries.some((other) => other.id !== entry.id && other.type === entry.type && other.key === entry.key && other.name === entry.name)
  return site !== undefined && shared ? `${entry.name} (${site})` : entry.name
}

/** Why Orivon turned a row off, or undefined when the revocation list in force does not name it. */
export type RevocationOf = (entry: IntegrationEntry) => string | undefined

/**
 * The scheme of each protocol row that is on, not revoked and not a scheme the browser or the internet keeps, in the order of the
 * rows. A scheme whose active row is revoked is claimed by nobody: one scheme, one row, never another row in its place.
 */
export function claimedSchemes (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): ClaimedScheme[] {
  const claimed: ClaimedScheme[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (entry.type !== 'protocol' || seen.has(entry.key)) continue
    seen.add(entry.key)
    const active = activeFor(entries, 'protocol', entry.key)
    if (active === undefined || revocationOf(active) !== undefined || isReservedScheme(active.key)) continue
    const declaration = active.declaration?.type === 'protocol' ? active.declaration : undefined
    claimed.push({
      scheme: active.key,
      followsNames: declaration?.followsNames === true,
      ...(declaration?.loadingScreen === undefined ? {} : { loadingScreen: declaration.loadingScreen }),
      row: active.id,
      name: active.name,
      ...(offeringSite(active) === undefined ? {} : { site: offeringSite(active) as string })
    })
  }
  return claimed
}

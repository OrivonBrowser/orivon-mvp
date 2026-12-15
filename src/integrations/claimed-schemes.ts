// The address schemes the registry of integrations serves now: the protocol rows that are the active one of their scheme and are
// not turned off by the revocation list. Pure over the rows, so the address table, the page that lists link schemes and the
// check at install read the same answer.

import type { Principal } from '../broker/policy/principal.js'
import type { SchemeClaim } from '../protocols/scheme-claims.js'
import { isReservedOrigin } from './reserved-origin.js'
import { declarationIdOf, loadFactsOf } from './load-rows.js'
import { isReservedScheme } from './reserved.js'
import { activeFor, entriesOfType } from './registry-model.js'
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
 * The scheme of each protocol row that is on, not revoked and not a scheme the browser or the internet keeps, in the person's order of the protocol rows
 * (`claim-order.ts`), so among the schemes that share an identity the first listed is the first claim. A scheme whose active row is revoked is claimed by
 * nobody: one scheme, one row, never another row in its place.
 */
export function claimedSchemes (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): ClaimedScheme[] {
  const claimed: ClaimedScheme[] = []
  for (const entry of entriesOfType(entries, 'protocol')) {
    if (entry.state !== 'on') continue
    const active = activeFor(entries, 'protocol', entry.key)
    if (active === undefined || active.id !== entry.id || revocationOf(active) !== undefined || isReservedScheme(active.key)) continue
    const declaration = active.declaration?.type === 'protocol' ? active.declaration : undefined
    claimed.push({
      scheme: active.key,
      followsNames: declaration?.followsNames === true,
      ...(declaration?.loadingScreen === undefined ? {} : { loadingScreen: declaration.loadingScreen }),
      ...(declaration?.identity === undefined ? {} : { identity: declaration.identity }),
      row: active.id,
      name: active.name,
      ...(offeringSite(active) === undefined ? {} : { site: offeringSite(active) as string })
    })
  }
  return claimed
}

/** A row of the load order that a protocol brought and the protocol entry that reads it: the row's own id in the person's order, before main makes a handle of it. */
export interface ClaimedRow {
  /** The id of the row's entry in the registry, which is its id in the person's load order. */
  readonly row: string
  /** The record type the row loads. */
  readonly record: string
  /** The scheme of the addresses the row asks about. */
  readonly scheme: string
  /** The protocol entry that declared the row and reads it, in the scheme: the integration the row is, whichever entry is the active one of the scheme. */
  readonly reader: IntegrationEntry
  /** The name its declaration gave the row (`CallRow.own`). */
  readonly own?: string
  /** Set when its declaration says the row reads only the network (`LoadRowDeclaration.networkOnly`). */
  readonly networkOnly?: true
  /**
   * Set for a row another integration brought with an `endpoint` that `reader` reads (`ProtocolIntegration.readsEndpoints`): the row's own integration's name and the site that offered it, and the
   * origin it declared, which is the only server the reader reaches for this row. Such a row is no row of the reader's own declaration: it has no `own`.
   */
  readonly endpoint?: { readonly name: string, readonly origin: string, readonly principal: Principal, readonly site?: string }
  /** The words its declaration gave the row (`LoadRowDeclaration`), when it worded it: what a page says when it offers the row. */
  readonly words?: { readonly source: string, readonly note: string, readonly offer?: string, readonly yes?: string }
}

/**
 * The row an installed data-gathering entry brings with an `endpoint`, read by the protocol that holds the scheme its record type is addressed in (a record type is addressed in the scheme of
 * its own name) as that scheme's active, not revoked claim, and lists the record type in `readsEndpoints`: the row is that protocol's to read, through the one server the
 * entry declared. A protocol that lists the record type but does not hold the scheme reads nothing of it. Undefined when the entry declares no `endpoint`, is revoked, or no such protocol holds the scheme.
 */
function endpointRowOf (entry: IntegrationEntry, entries: readonly IntegrationEntry[], revocationOf: RevocationOf): ClaimedRow | undefined {
  const declaration = entry.declaration
  if (entry.principal === undefined || declaration?.type !== 'data-gathering' || declaration.endpoint === undefined || revocationOf(entry) !== undefined) return undefined
  const reader = activeFor(entries, 'protocol', entry.key)
  if (reader === undefined || revocationOf(reader) !== undefined || isReservedScheme(reader.key)) return undefined
  if (reader.declaration?.type !== 'protocol' || reader.declaration.readsEndpoints?.includes(entry.key) !== true) return undefined
  const facts = loadFactsOf(entry)
  const words = facts?.worded === true ? { source: facts.source, note: facts.note, ...(facts.offer === undefined ? {} : { offer: facts.offer }), ...(facts.yes === undefined ? {} : { yes: facts.yes }) } : undefined
  const site = offeringSite(entry)
  return { row: entry.id, record: entry.key, scheme: reader.key, reader, endpoint: { name: entry.name, origin: declaration.endpoint, principal: entry.principal, ...(site === undefined ? {} : { site }) }, ...(words === undefined ? {} : { words }) }
}

/**
 * The rows protocols brought that are read now: each is read by the protocol that declared it, while that protocol is on in the scheme its records are addressed
 * in and is not revoked. A row whose protocol is off, removed or revoked is in no list, so it loads nothing and is never answered for.
 */
export function claimedRows (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): ClaimedRow[] {
  return rowsOf(entries, revocationOf, true)
}

/** The rows protocols brought whose protocol is in the registry and is not read now (off, idle or revoked): nothing answers for them, and a name whose record one would load says so. */
export function idleRows (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): ClaimedRow[] {
  return rowsOf(entries, revocationOf, false)
}

function rowsOf (entries: readonly IntegrationEntry[], revocationOf: RevocationOf, reading: boolean): ClaimedRow[] {
  const rows: ClaimedRow[] = []
  for (const entry of entries) {
    if (entry.type === 'data-gathering' && entry.declaration?.type === 'data-gathering') {
      // A server's row is read by the protocol that holds its scheme and is on, so it is a row of the reading pass and is never idle.
      const brought = reading ? endpointRowOf(entry, entries, revocationOf) : undefined
      if (brought !== undefined) rows.push(brought)
      continue
    }
    if (entry.type !== 'data-gathering' || entry.declaration?.type !== 'protocol') continue
    // The scheme of a row's records is the declaring protocol's own: a protocol that serves several reads its rows under the first of them its registry holds.
    const owner = declarationIdOf(entry)
    const reader = entries.find((each) => each.type === 'protocol' && each.id === owner)
    if (reader === undefined || isReservedScheme(reader.key) || (reader.state === 'on' && revocationOf(reader) === undefined) !== reading) continue
    const scheme = reader.key
    const facts = loadFactsOf(entry)
    const words = facts?.worded === true ? { source: facts.source, note: facts.note, ...(facts.offer === undefined ? {} : { offer: facts.offer }), ...(facts.yes === undefined ? {} : { yes: facts.yes }) } : undefined
    rows.push({ row: entry.id, record: entry.key, scheme, reader, ...(facts === undefined ? {} : { own: facts.own }), ...(facts?.networkOnly === true ? { networkOnly: true as const } : {}), ...(words === undefined ? {} : { words }) })
  }
  return rows
}

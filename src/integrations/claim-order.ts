// The person's order of the protocol rows that share an identity (`ProtocolIntegration.identity`): the schemes whose addresses name the same kind of content. The protocol type is one list
// across its schemes (`ONE_LIST_TYPES`), and among the rows that declare one identity the first in that list is the one taken at its word for that content. Where a row joins that list
// and how the person moves one is here, pure over the entries, so an install, an update, the pre-install and the page's move all place a claim by one rule.

import type { EntryRef, IntegrationEntry } from './registry-model.js'
import { claimedSchemes } from './claimed-schemes.js'
import type { RevocationOf } from './claimed-schemes.js'
import { entriesOfType, findEntry } from './registry-model.js'
import { placeList, refOf } from './registry-commit.js'
import type { RegistryEdit } from './registry-edit.js'

/** Whether a row is the browser's own: what a joining claim of the same identity is placed after. */
export type IsOwn = (entry: IntegrationEntry) => boolean

/** A row the build's own files hold: the one kind of row every registry can tell by the row alone. */
export const isBuiltIn: IsOwn = (entry) => entry.builtIn

/**
 * The row of `members` that came with the browser and can take a key's place: a built-in first, else one of `own`, such as a row of a package the build carries.
 * Only the rows `fits` says yes to are looked at.
 */
export function shippedRow (members: readonly IntegrationEntry[], own: IsOwn, fits: (row: IntegrationEntry) => boolean = () => true): IntegrationEntry | undefined {
  const fitting = members.filter(fits)
  return fitting.find(isBuiltIn) ?? fitting.find(own)
}

/** The identity a protocol row's declaration names, or undefined for a row of another type or a protocol that names none. */
export function claimIdentityOf (entry: Pick<IntegrationEntry, 'type' | 'declaration'>): string | undefined {
  return entry.type === 'protocol' && entry.declaration?.type === 'protocol' ? entry.declaration.identity : undefined
}

/**
 * Where among `list` (the protocol rows in the person's order, without `row`) a row joining lands: after the last row of its identity, and the browser's own among them first: a row of the
 * browser's own lands after the last other row of its own and before every other row of the identity, so the browser's own stay ahead until the person moves one. Undefined for a row that names
 * no identity, which has no place to keep.
 */
export function landingAt (list: readonly IntegrationEntry[], row: IntegrationEntry, own: IsOwn): number | undefined {
  const identity = claimIdentityOf(row)
  if (identity === undefined) return undefined
  const sharing = list.flatMap((member, index) => claimIdentityOf(member) === identity ? [index] : [])
  const last = sharing.at(-1)
  if (last === undefined) return list.length
  if (!own(row)) return last + 1
  const lastOwn = sharing.filter((index) => own(list[index] as IntegrationEntry)).at(-1)
  return lastOwn === undefined ? sharing[0] as number : lastOwn + 1
}

/** `entries` with the protocol row `ref` placed as a row that joins its identity is placed (`landingAt`); the same entries for a row that names no identity or is not there. */
export function relandClaim (entries: readonly IntegrationEntry[], ref: EntryRef, own: IsOwn): readonly IntegrationEntry[] {
  const row = findEntry(entries, ref)
  if (row === undefined || row.type !== 'protocol') return entries
  const list = entriesOfType(entries, 'protocol').filter((member) => refOf(member) !== refOf(row))
  const at = landingAt(list, row, own)
  if (at === undefined) return entries
  list.splice(at, 0, row)
  return placeList(entries, 'protocol', list)
}

/**
 * `entries` with every protocol row that names an identity and that `own` says is the browser's own (an installed row of a package the build adds; with `origin`, only those of that site) placed as a row of the browser's own joins (`landingAt` with `own`), in the order they
 * stand. They are taken out of the list first and put back one by one, so the rows of one site stand together after the own rows already there, whatever stood between them before. It undoes a person's move of such a row: it is
 * for rows that have just joined, and for the one start that brings an order from before the person could move a claim.
 */
export function landOwnClaims (entries: readonly IntegrationEntry[], own: IsOwn, origin?: string): readonly IntegrationEntry[] {
  const all = entriesOfType(entries, 'protocol')
  const rows = all.filter((row) => !row.builtIn && own(row) && (origin === undefined || row.origin === origin) && claimIdentityOf(row) !== undefined)
  if (rows.length === 0) return entries
  const taken = new Set(rows.map(refOf))
  const list = all.filter((row) => !taken.has(refOf(row)))
  for (const row of rows) list.splice(landingAt(list, row, own) ?? list.length, 0, row)
  return placeList(entries, 'protocol', list)
}

/**
 * Moves the row `ref` to a place among `among`, the rows of one identity as the person sees them in order (the row included), counted from 0 among the others: it goes right before the row now at
 * that place, or after the last when the place is past them. Rows of that identity the person does not see (idle or turned off ones) keep their own order beside it.
 */
export function moveClaim (entries: readonly IntegrationEntry[], ref: EntryRef, among: readonly EntryRef[], toIndex: number): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined || row.type !== 'protocol' || !among.some((each) => refOf(each) === refOf(row))) return { ok: false, reason: 'unknown-entry' }
  if (!Number.isInteger(toIndex) || toIndex < 0) return { ok: false, reason: 'invalid-position' }
  const others = among.filter((each) => refOf(each) !== refOf(row))
  if (others.length === 0) return { ok: true, entries }
  const list = entriesOfType(entries, 'protocol').filter((member) => refOf(member) !== refOf(row))
  const before = toIndex < others.length
  const anchor = (before ? others[toIndex] : others[others.length - 1]) as EntryRef
  const at = list.findIndex((member) => refOf(member) === refOf(anchor))
  if (at < 0) return { ok: false, reason: 'unknown-entry' }
  list.splice(before ? at : at + 1, 0, row)
  return { ok: true, entries: placeList(entries, 'protocol', list) }
}

/** `moveClaim` among the schemes served now that share the identity of the one `ref` serves, as the page draws them (`claimedSchemes`); a row that serves no scheme with an identity is not there to move. */
export function moveServedClaim (entries: readonly IntegrationEntry[], ref: EntryRef, toIndex: number, revocationOf: RevocationOf): RegistryEdit {
  const claims = claimedSchemes(entries, revocationOf)
  const identity = claims.find((claim) => claim.row === ref.id && claim.scheme === ref.key)?.identity
  if (identity === undefined) return { ok: false, reason: 'unknown-entry' }
  return moveClaim(entries, ref, claims.filter((claim) => claim.identity === identity).map((claim) => ({ id: claim.row, key: claim.scheme })), toIndex)
}

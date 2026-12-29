// How the rows of one group are put back among the others after an edit: numbered from 0, with the default settled where the type keeps
// one, and a one-list type's key kept in the places its rows held. Pure; `registry-edit.ts` and `engine-order.ts` build on it.

import type { IntegrationType } from '../contracts/index.js'
import { DEFAULTED_TYPES, ONE_LIST_TYPES, entriesOfType } from './registry-model.js'
import type { IntegrationEntry } from './registry-model.js'

/** The rows of one type and key after an edit, renumbered from 0, with the default settled where the type keeps one. */
function settle (type: IntegrationType, rows: readonly IntegrationEntry[]): IntegrationEntry[] {
  const numbered = rows.map((row, index) => row.order === index ? row : { ...row, order: index })
  if (!DEFAULTED_TYPES.has(type) || numbered.length === 0) return numbered
  const winner = numbered.find((row) => row.isDefault === true && row.state === 'on') ??
    numbered.find((row) => row.state === 'on') ??
    numbered.find((row) => row.isDefault === true) ??
    numbered[0]
  return numbered.map((row) => {
    if ((row === winner) === (row.isDefault === true)) return row
    const { isDefault: _, ...rest } = row
    return row === winner ? { ...rest, isDefault: true } : rest
  })
}

export const refOf = (row: Pick<IntegrationEntry, 'id' | 'key'>): string => `${row.id}\n${row.key}`

/** `entries` with the rows of the type put in the sequence `sequence`, numbered from 0 along it; other types stay where they are, and a row the entries lack goes last. */
export function placeList (entries: readonly IntegrationEntry[], type: IntegrationType, sequence: readonly IntegrationEntry[]): IntegrationEntry[] {
  const numbered = sequence.map((row, index) => row.order === index ? row : { ...row, order: index })
  const byRef = new Map(numbered.map((row) => [refOf(row), row]))
  const placed = new Set<string>()
  const result: IntegrationEntry[] = []
  for (const entry of entries) {
    if (entry.type !== type) {
      result.push(entry)
      continue
    }
    const next = byRef.get(refOf(entry))
    if (next === undefined) continue
    result.push(next)
    placed.add(refOf(entry))
  }
  for (const row of numbered) if (!placed.has(refOf(row))) result.push(row)
  return result
}

/**
 * A one-list type's key after an edit: its rows take the places the key's rows held in the list, in their new order, so no
 * row of another key moves. A row the key did not have goes right after the key's last row, or at the end of the list.
 */
function commitList (entries: readonly IntegrationEntry[], type: IntegrationType, key: string, rows: readonly IntegrationEntry[]): IntegrationEntry[] {
  const heldIds = new Set(entries.filter((entry) => entry.type === type && entry.key === key).map((entry) => entry.id))
  const survivors = rows.filter((row) => heldIds.has(row.id))
  const incoming = rows.filter((row) => !heldIds.has(row.id))
  const survivorIds = new Set(survivors.map((row) => row.id))
  const next: IntegrationEntry[] = []
  let after = -1
  let taken = 0
  for (const row of entriesOfType(entries, type)) {
    if (row.key !== key) {
      next.push(row)
      continue
    }
    if (!survivorIds.has(row.id)) continue
    next.push(survivors[taken] as IntegrationEntry)
    taken += 1
    after = next.length
  }
  next.splice(after < 0 ? next.length : after, 0, ...incoming)
  return placeList(entries, type, next)
}

/** Puts a group's rows back among the others, where the group's rows were, and appends the rows that are new. */
export function commit (entries: readonly IntegrationEntry[], type: IntegrationType, key: string, rows: readonly IntegrationEntry[]): IntegrationEntry[] {
  if (ONE_LIST_TYPES.has(type)) return commitList(entries, type, key, rows)
  const settled = settle(type, rows)
  const byId = new Map(settled.map((row) => [row.id, row]))
  const placed = new Set<string>()
  const result: IntegrationEntry[] = []
  for (const entry of entries) {
    if (entry.type !== type || entry.key !== key) {
      result.push(entry)
      continue
    }
    const next = byId.get(entry.id)
    if (next === undefined) continue
    result.push(next)
    placed.add(entry.id)
  }
  for (const row of settled) if (!placed.has(row.id)) result.push(row)
  return result
}

/**
 * `rows`, the rows of one exclusive key, with `taker` and `left` (the row it makes idle) in each other's place. In a one-list type a key's rows hold slots in the list, and what the person orders is the key's place there, so the row that
 * serves the key now stands where the one it replaces stood: choosing another integration for a scheme never moves that scheme in the person's order, and never makes another scheme first.
 */
export function takingPlace (rows: readonly IntegrationEntry[], taker: IntegrationEntry, left: IntegrationEntry | undefined): readonly IntegrationEntry[] {
  if (left === undefined || !ONE_LIST_TYPES.has(taker.type)) return rows
  const from = rows.findIndex((member) => member.id === taker.id)
  const to = rows.findIndex((member) => member.id === left.id)
  if (from < 0 || to < 0) return rows
  const next = [...rows]
  next[from] = rows[to] as IntegrationEntry
  next[to] = rows[from] as IntegrationEntry
  return next
}

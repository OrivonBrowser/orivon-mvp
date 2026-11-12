// Where the engine row stands in a group of name resolvers. The engine row is the browser's own networking shown as a row (`ENGINE_NAME`): the rows above
// it answer a name first, in the person's order, and it answers what none of them did. For a namespace the internet's DNS answers (`isEngineFirstNamespace`)
// an integration is installed below it, where it is never asked, and the person confirms a move above it. Pure: `registry-edit.ts` applies these.

import type { NewBuiltIn } from './registry-edit.js'
import { commit } from './registry-commit.js'
import { ENGINE_NAME, engineRowId, entriesOf, isEngineRow } from './registry-model.js'
import type { IntegrationEntry } from './registry-model.js'
import { isEngineFirstNamespace } from './reserved.js'

/** The built-in row of the engine in the group of `key`. */
export const engineRowOf = (key: string): NewBuiltIn =>
  ({ builtIn: true, id: engineRowId(key), type: 'name-resolution', key, name: ENGINE_NAME, engine: true, installedAt: 0 })

/** The rows of a group that stand above its engine row, none when the group has no engine row. */
export function aboveEngine (rows: readonly IntegrationEntry[]): IntegrationEntry[] {
  const engineAt = rows.findIndex(isEngineRow)
  return engineAt === -1 ? [] : rows.slice(0, engineAt)
}

/**
 * `members`, a group's rows in order, with the installed row `row` placed: directly above the engine row, under the rows already above it, or below the
 * engine row where the internet's DNS answers the namespace. A group with no engine row takes the row last.
 */
export function withInstalledRow (members: readonly IntegrationEntry[], row: IntegrationEntry): IntegrationEntry[] {
  const engineAt = members.findIndex(isEngineRow)
  if (engineAt === -1 || isEngineFirstNamespace(row.key)) return [...members, row]
  return [...members.slice(0, engineAt), row, ...members.slice(engineAt)]
}

/** The rows of `after` that stand above the engine row in a group the internet's DNS answers and did not in `before`: a move that needs the person's yes. */
export function newlyAboveEngine (key: string, before: readonly IntegrationEntry[], after: readonly IntegrationEntry[]): IntegrationEntry[] {
  if (!isEngineFirstNamespace(key)) return []
  const was = new Set(aboveEngine(before).map((row) => row.id))
  return aboveEngine(after).filter((row) => !was.has(row.id))
}

/**
 * Whether the group of every other name has its engine row off and nothing above it that is on: no name would be answered. The engine row of
 * that group is switched off only while an integration row above it answers.
 */
export function leavesOtherNamesBare (rows: readonly IntegrationEntry[]): boolean {
  const engine = rows.find(isEngineRow)
  return engine !== undefined && engine.state === 'off' && !aboveEngine(rows).some((row) => row.state !== 'off')
}

/**
 * Every installed resolver row above the engine row of a group whose namespace the internet's DNS answers moves below it, once, unless the row records that the
 * person placed it (`enginePlaced`): a namespace that ICANN delegated after the row was installed would otherwise take every name under it from DNS without
 * the person having said so. A moved row records it, so the person may move it back above.
 */
export function settleEngineFirst (entries: readonly IntegrationEntry[]): IntegrationEntry[] {
  let next = [...entries]
  const keys = new Set(entries.filter((row) => row.type === 'name-resolution' && !isEngineRow(row) && isEngineFirstNamespace(row.key)).map((row) => row.key))
  for (const key of keys) {
    const rows = entriesOf(next, 'name-resolution', key)
    const engineAt = rows.findIndex(isEngineRow)
    const above = rows.slice(0, Math.max(engineAt, 0))
    const moving = above.filter((row) => row.enginePlaced !== true)
    if (engineAt === -1 || moving.length === 0) continue
    const staying = above.filter((row) => row.enginePlaced === true)
    const engine = rows[engineAt] as IntegrationEntry
    next = commit(next, 'name-resolution', key, [...staying, engine, ...moving.map((row) => ({ ...row, enginePlaced: true as const })), ...rows.slice(engineAt + 1)])
  }
  return next
}

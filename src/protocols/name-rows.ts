// Which rows of a group of name resolvers are asked for a name. Pure over the rows handed in; the groups are the router's (`name-router.ts`).

import type { NameRow } from './name-router.js'

/** The integration rows of a group that are on and asked before the chain ends: those above the engine row, up to a row that is stopped or revoked, which ends it. */
export function askedRows (rows: readonly NameRow[]): NameRow[] {
  const asked: NameRow[] = []
  for (const row of rows) {
    if (row.state === 'off') continue
    if (row.kind === 'engine') break
    if (row.state !== 'on') break
    asked.push(row)
  }
  return asked
}

/** Whether the row `id` is one of those asked, or one they read through, in a group whose engine row is on: a name that row must not be asked for may then be left to the engine. */
export function asksWithEngine (rows: readonly NameRow[], id: string): boolean {
  return askedRows(rows).some((row) => row.id === id || row.reads?.includes(id) === true) && !rows.some((row) => row.kind === 'engine' && row.state === 'off')
}

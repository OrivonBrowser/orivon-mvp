// What the route does before it applies anything the name router decides: it waits for the router's first table. A session's first setting, the
// settings of the requests made with no session and the composed script are made from the table, and one made from an empty table sends a name the
// person gave to an integration to the computer's DNS or proxy. Until the table is there the sessions stay held and the requests with no session stay
// on the launch's dead end. Pure over the router it is handed, except `holdForFirstNameTable`, which hands it the browser's. DESIGN.md says why the wait is first and why its bound is closed.

import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NameRouter } from '../../protocols/name-router.js'
import { noteProblem } from '../diagnostics/problem-hook.js'

/**
 * How long the route waits for the first table before it closes it. Provisional: the registry the table is made from is read from files at the start,
 * before the route starts, so the table is there at once unless the subsystem that feeds it failed.
 */
export const FIRST_TABLE_MS = 5_000

export interface FirstTableOptions {
  readonly boundMs?: number
  readonly log?: (message: string) => void
  /** Called once, when the wait ended by closing the table. */
  readonly onClosed?: () => void
}

/**
 * Resolves `table` once the router has one (at once when it does), or `closed` after `boundMs` without one, having closed the router's table: every name is then on
 * the integration path with nothing to answer it, "Nothing here", never the engine's, until a table is fed.
 */
export async function untilFirstNameTable (router: Pick<NameRouter, 'hasTable' | 'whenTable' | 'failClosed'>, options: FirstTableOptions = {}): Promise<'table' | 'closed'> {
  if (router.hasTable()) return 'table'
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<void>((resolve) => { timer = setTimeout(resolve, options.boundMs ?? FIRST_TABLE_MS) })
  await Promise.race([router.whenTable(), bound])
  clearTimeout(timer)
  if (router.hasTable()) return 'table'
  router.failClosed()
  options.log?.('[route] the name router had no table in time, so every name is held on the integration path with nothing to answer it until it has one')
  options.onClosed?.()
  return 'closed'
}

/** The wait on the browser's router, which says in a report why every name reads "Nothing here" when it closes the table. */
export async function holdForFirstNameTable (): Promise<void> {
  await untilFirstNameTable(NAME_ROUTER, {
    log: (message) => { console.error(message) },
    onClosed: () => { noteProblem({ area: 'names', code: 'no-first-table', summary: 'Orivon could not tell which names the integrations carry, so it opens no name until it can.' }) }
  })
}

// A row of the load order that an integration brought with its protocol declaration, as main hands it to the host: which row it is, the record type it loads,
// and the handle of the integration that reads it. Main may be mistaken about what is safe, so the host checks every field before it builds a gatherer.

import { isRowHandle } from '../scheme-claims.js'
import { BUILTIN_ROW_IDS, isRowId } from '../resolution/load-order.js'
import { RECORD_TYPES } from '../resolution/records.js'

export interface SchemeRowSource {
  /** The row's id in the person's order. */
  readonly row: string
  /** The record type the row loads. */
  readonly record: string
  /** The scheme of the addresses the row asks about. */
  readonly scheme: string
  /** The handle of the integration that reads the row, as `protocol-schemes` names a claim's row: only main maps it back. */
  readonly handle: string
  /** The integration's name, shown over the words of the loading screen. */
  readonly name: string
  /** The site that offered the integration, as a person reads it; absent for one the browser carries. */
  readonly site?: string
  /** The integration that reads the row is not on: the row answers that no integration is, and no handle of it is one main answers a call for. */
  readonly idle?: true
}

const WORD = /^[a-z][a-z0-9-]{0,31}$/

/** The rows of `list` that are well formed, each once, in the order given. */
export function acceptedRowSources (list: readonly unknown[] | undefined): SchemeRowSource[] {
  const kept: SchemeRowSource[] = []
  for (const candidate of list ?? []) {
    if (typeof candidate !== 'object' || candidate === null) continue
    const { row, record, scheme, handle, name, site, idle } = candidate as Record<string, unknown>
    if (!isRowId(row) || (BUILTIN_ROW_IDS as readonly string[]).includes(row) || typeof record !== 'string' || !(RECORD_TYPES as readonly string[]).includes(record) || typeof scheme !== 'string' || !WORD.test(scheme) || !isRowHandle(handle)) continue
    if (typeof name !== 'string' || name.length === 0 || name.length > 64 || (site !== undefined && (typeof site !== 'string' || site.length > 128))) continue
    if (kept.some((each) => each.row === row)) continue
    kept.push({ row, record, scheme, handle, name, ...(typeof site === 'string' ? { site } : {}), ...(idle === true ? { idle: true as const } : {}) })
  }
  return kept
}

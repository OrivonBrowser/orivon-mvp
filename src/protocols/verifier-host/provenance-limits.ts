// The caps main checks a mount reply against (`protocol.ts`), applied to what the host puts in one:
// a producer that sends more has the whole reply refused.

import type { SiteProvenance, SiteSource } from './protocol.js'
import { MAX_LOAD_ROWS, MAX_SOURCE_FAILURES, MAX_SOURCE_ID, MAX_SOURCE_MESSAGE, MAX_SOURCE_NAME } from './protocol.js'
import { rowNameOf } from '../resolution/load-order.js'
import type { InstalledRows } from '../resolution/load-order.js'
import type { ServedFrom } from '../resolution/providers.js'
import { integrationLabel } from '../scheme-claims.js'
import type { SchemeClaim } from '../scheme-claims.js'
import type { SourceFailure } from '../resolution/records.js'

function clampFailure (failure: SourceFailure): SourceFailure {
  return failure.source.length <= MAX_SOURCE_ID && failure.message.length <= MAX_SOURCE_MESSAGE
    ? failure
    : { ...failure, source: failure.source.slice(0, MAX_SOURCE_ID), message: failure.message.slice(0, MAX_SOURCE_MESSAGE) }
}

/** `served` with its failures and the reader that checked its bytes cut to the caps; the same object when it is already within them. */
export function clampServedFrom (served: ServedFrom): ServedFrom {
  const failed = served.failed
  const clamped = failed?.slice(0, MAX_SOURCE_FAILURES).map(clampFailure)
  const checked = served.checkedBy === undefined ? undefined : fitted(served.checkedBy.id, served.checkedBy.name)
  const failuresFit = failed === undefined || (clamped?.length === failed.length && clamped.every((failure, index) => failure === failed[index]))
  const checkerFits = served.checkedBy === undefined || (checked?.id === served.checkedBy.id && checked.name === served.checkedBy.name)
  const keyed = served.keyedBy === undefined ? undefined : fitted(served.keyedBy.id, served.keyedBy.name)
  const keyerFits = served.keyedBy === undefined || (keyed?.id === served.keyedBy.id && keyed.name === served.keyedBy.name)
  if (failuresFit && checkerFits && keyerFits) return served
  return { ...served, ...(clamped === undefined ? {} : { failed: clamped }), ...(checked === undefined ? {} : { checkedBy: checked }), ...(keyed === undefined ? {} : { keyedBy: keyed }) }
}

type Rows = NonNullable<SiteProvenance['rows']>

/** `rows` cut to the caps. */
export function clampRows (rows: Rows): Rows {
  return rows.slice(0, MAX_LOAD_ROWS).map((entry) => entry.row.length <= MAX_SOURCE_ID ? entry : { ...entry, row: entry.row.slice(0, MAX_SOURCE_ID) })
}

/** A row's id and its name as a mount's provenance may carry them: both cut to the caps, the name without a control or format character, and the id itself when none of the name is left. */
function fitted (row: string, shown: string): SiteSource {
  const name = shown.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, MAX_SOURCE_NAME).trim()
  const id = row.slice(0, MAX_SOURCE_ID)
  return { id, name: name === '' ? id : name }
}

/** The source of the row `row` as a mount's provenance names it: the row and its name cut to the cap. */
export function sourceOf (row: string, installed: InstalledRows): SiteSource {
  return fitted(row, rowNameOf(row, installed))
}

/** The source of a mount a claimed scheme's row made: the row by its handle and the integration by the name every screen gives it, within the cap. */
export function schemeSourceOf (by: SchemeClaim['by']): SiteSource {
  return { id: by.row, name: integrationLabel(by, MAX_SOURCE_NAME) }
}

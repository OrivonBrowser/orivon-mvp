// The caps main checks a mount reply against (`protocol.ts`), applied to what the host puts in one:
// a producer that sends more has the whole reply refused.

import type { SiteProvenance } from './protocol.js'
import { MAX_LOAD_ROWS, MAX_SOURCE_FAILURES, MAX_SOURCE_ID, MAX_SOURCE_MESSAGE } from './protocol.js'
import type { ServedFrom } from '../resolution/providers.js'
import type { SourceFailure } from '../resolution/records.js'

function clampFailure (failure: SourceFailure): SourceFailure {
  return failure.source.length <= MAX_SOURCE_ID && failure.message.length <= MAX_SOURCE_MESSAGE
    ? failure
    : { ...failure, source: failure.source.slice(0, MAX_SOURCE_ID), message: failure.message.slice(0, MAX_SOURCE_MESSAGE) }
}

/** `served` with its failures cut to the caps; the same object when it is already within them. */
export function clampServedFrom (served: ServedFrom): ServedFrom {
  const failed = served.failed
  if (failed === undefined) return served
  const clamped = failed.slice(0, MAX_SOURCE_FAILURES).map(clampFailure)
  return clamped.length === failed.length && clamped.every((failure, index) => failure === failed[index]) ? served : { ...served, failed: clamped }
}

type Rows = NonNullable<SiteProvenance['rows']>

/** `rows` cut to the caps. */
export function clampRows (rows: Rows): Rows {
  return rows.slice(0, MAX_LOAD_ROWS).map((entry) => entry.row.length <= MAX_SOURCE_ID ? entry : { ...entry, row: entry.row.slice(0, MAX_SOURCE_ID) })
}

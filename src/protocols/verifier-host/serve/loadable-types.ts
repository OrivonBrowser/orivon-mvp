import type { NameRecord, RecordType } from '../../resolution/records.js'
import { recordTypeOf } from '../../resolution/walk.js'

/** The distinct types of `records` that a row could load. */
export function loadableTypes (records: readonly NameRecord[]): RecordType[] {
  const types = new Set<RecordType>()
  for (const record of records) {
    const type = recordTypeOf(record)
    if (type !== undefined && type !== 'ddoc' && type !== 'link') types.add(type)
  }
  return [...types]
}

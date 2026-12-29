// The text keys a name's records are read from: the one place they are gathered. A record type's key is its own (`textKey` in `src/standards/record-types/`); the keys of the
// two records that are no record type's are here.

import { RECORD_TYPES } from '../../standards/record-types/index.js'
import type { RecordType } from './records.js'

/** Every record a name carries beside its contenthash, by its record type or, for a bundle hash and a link, its own word. */
export type TextRecordType = Exclude<RecordType, 'contenthash'>

/** The keys of the records that are no record type's: a DDOC bundle's, and ENSIP-5's `url`, which is shown and never loaded under the name (`link`). */
const OTHER_KEYS = { ddoc: 'content.ddoc', link: 'url' } as const

const OWN_KEYS = RECORD_TYPES.flatMap((definition) => definition.textKey === undefined ? [] : [[definition.recordType as TextRecordType, definition.textKey] as const])

/** The text key of each record type a name carries beside its contenthash, in the order of the record types' data, then the two records that are no type's. */
export const RECORD_KEYS: Readonly<Record<TextRecordType, string>> = Object.fromEntries([...OWN_KEYS, ...Object.entries(OTHER_KEYS)]) as Record<TextRecordType, string>

/** The order the keys are read in, and the order their records are returned in. */
export const TEXT_RECORD_TYPES: readonly TextRecordType[] = [...OWN_KEYS.map(([type]) => type), 'ddoc', 'link']

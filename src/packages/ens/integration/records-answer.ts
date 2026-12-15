import { writtenOf } from '../../../standards/record-reading.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'

// A name's records as `NAMES_0_1` writes them: the contenthash as the name's default with the protocol it is of, and the text records the standard lists, each as the address a person
// reads. A record this build cannot spell, or that is only a link, is left out.

/** The most records an answer lists, the longest value of one and the longest protocol word, as the standard bounds them. */
const MAX_RECORDS = 16
const MAX_VALUE = 2048
const MAX_PROTOCOL = 32

/** The record types the standard lists besides `contentHash`. */
const LISTED = ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http', 'ddoc'] as const
type Listed = (typeof LISTED)[number]
const isListed = (type: string): type is Listed => (LISTED as readonly string[]).includes(type)

const fits = (value: string): boolean => value.length <= MAX_VALUE

export interface TextAnswer {
  readonly ownerDefault: { readonly type: string, readonly value: string } | null
  readonly records: ReadonlyArray<{ readonly type: Listed, readonly value: string }>
}

/** The answer for the records a resolution read: the contenthash as the default, the listed text records after it, and nothing this build cannot read. */
export function textAnswerOf (records: readonly NameRecord[]): TextAnswer {
  const defaultRecord = records.find((record) => record.type === 'contenthash')
  const asDefault = defaultRecord === undefined ? undefined : writtenOf(defaultRecord.pointer)
  const listed: Array<{ readonly type: Listed, readonly value: string }> = []
  const add = (type: Listed, value: string | undefined): void => {
    if (value !== undefined && fits(value) && listed.length < MAX_RECORDS) listed.push({ type, value })
  }
  for (const record of records) {
    if (isListed(record.type)) add(record.type, writtenOf(record.pointer)?.value)
  }
  return { ownerDefault: asDefault === undefined || !fits(asDefault.value) ? null : { type: asDefault.protocol.slice(0, MAX_PROTOCOL), value: asDefault.value }, records: listed }
}

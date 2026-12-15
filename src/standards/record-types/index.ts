// The record types Orivon defines, one JSON file each, validated one by one and as a list when this module loads: a bad file, or a code,
// prefix, namespace or protocol word two types share, stops the load. The text key a record is read from, the name a person calls it by,
// and how its records read are in the file; the names of the contenthash codes no type reads are in `unread-codes.json`.

import { validateRecordType, validateRecordTypes, validateUnreadCodes, type RecordTypeDefinition } from '../record-type.js'
import arw from './arw.json'
import bzz from './bzz.json'
import ethfs from './ethfs.json'
import http from './http.json'
import https from './https.json'
import ipfs from './ipfs.json'
import magnet from './magnet.json'
import unreadCodes from './unread-codes.json'
import web3 from './web3.json'

function defined (input: unknown): RecordTypeDefinition {
  const result = validateRecordType(input)
  if (!result.ok) throw new Error(`record type is not valid: ${result.errors.join('; ')}`)
  return result.definition
}

/** The record types a site can be loaded from, validated when this module loads. */
export const RECORD_TYPES: readonly RecordTypeDefinition[] = [ipfs, bzz, arw, magnet, ethfs, web3, https, http].map(defined)

const listed = validateRecordTypes(RECORD_TYPES)
if (!listed.ok) throw new Error(`record types disagree: ${listed.errors.join('; ')}`)

const readCodes = new Set(RECORD_TYPES.flatMap((definition) => (definition.contenthash ?? []).flatMap((entry) => 'code' in entry ? [entry.code] : [])))
const unread = validateUnreadCodes(unreadCodes, readCodes)
if (!unread.ok) throw new Error(`unread codes are not valid: ${unread.errors.join('; ')}`)

/** What a contenthash code no record type reads is called, to word the record as unsupported. */
export const UNREAD_CODE_NAMES: ReadonlyMap<number, string> = new Map(unread.codes.map((one) => [one.code, one.name]))

/** The definition of `recordType`, or undefined. */
export function recordTypeDefinition (recordType: string): RecordTypeDefinition | undefined {
  return RECORD_TYPES.find((definition) => definition.recordType === recordType)
}

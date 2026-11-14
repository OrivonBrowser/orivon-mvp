// The record types Orivon defines, one JSON file each. The ENS text key a
// record is read from is not repeated here: it lives in one constant beside
// the resolver, and a test pins that every record type here has one once that file exists.

import { validateRecordType, type RecordTypeDefinition } from '../record-type.js'
import arw from './arw.json'
import bzz from './bzz.json'
import ethfs from './ethfs.json'
import http from './http.json'
import https from './https.json'
import ipfs from './ipfs.json'
import magnet from './magnet.json'
import web3 from './web3.json'

function defined (input: unknown): RecordTypeDefinition {
  const result = validateRecordType(input)
  if (!result.ok) throw new Error(`record type is not valid: ${result.errors.join('; ')}`)
  return result.definition
}

/** The record types a site can be loaded from, validated when this module loads. */
export const RECORD_TYPES: readonly RecordTypeDefinition[] = [ipfs, bzz, arw, magnet, ethfs, web3, https, http].map(defined)

/** The definition of `recordType`, or undefined. */
export function recordTypeDefinition (recordType: string): RecordTypeDefinition | undefined {
  return RECORD_TYPES.find((definition) => definition.recordType === recordType)
}

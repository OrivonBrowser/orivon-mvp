// A name on Solana, read from the accounts Unstoppable Domains' program keeps: a name is a token whose address follows from its two labels, and each record is an account
// whose address follows from the token, the key and the version of the name's records, which the program raises when it clears them. All of it is derived here, so a server is
// asked for accounts and never for a name.
import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha2'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils'
import { base58, base64 } from '@scure/base'
import { KEYS } from './records.js'
import type { Held } from './records.js'
import type { Ask } from './servers.js'

/** The program that keeps the names, and the token program its tokens are of. */
export const PROGRAM = '6eLvwb1dwtV5coME517Ki53DojQaRLUctY9qHqAsS9G2'
export const TOKEN_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

/** The version byte every address of the program starts from. */
const V1 = Uint8Array.of(1)
const PDA_MARK = utf8ToBytes('ProgramDerivedAddress')
/** The first eight bytes of each kind of account, from the program's published interface. */
const PROPERTIES_KIND = Uint8Array.of(247, 96, 98, 87, 105, 137, 116, 194)
const RECORD_KIND = Uint8Array.of(254, 233, 117, 252, 76, 166, 146, 139)
/** Where a name's properties hold the time it ends, in seconds since 1970 (0 for never), and the version of its records. */
const EXPIRES_AT = 8
const VERSION_AT = 16
/** Where a token's account holds its supply. */
const SUPPLY_AT = 36

const programBytes = base58.decode(PROGRAM)

function onCurve (bytes: Uint8Array): boolean {
  try {
    ed25519.ExtendedPoint.fromHex(bytes)
    return true
  } catch {
    return false
  }
}

/** The address the program derives from `seeds`: the first hash, counting the last seed down from 255, that is no public key. */
function derived (seeds: readonly Uint8Array[]): Uint8Array {
  for (let bump = 255; bump >= 0; bump--) {
    const hash = sha256(concatBytes(...seeds, Uint8Array.of(bump), programBytes, PDA_MARK))
    if (!onCurve(hash)) return hash
  }
  throw new Error('no address')
}

function u64 (value: bigint): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, value, true)
  return bytes
}

/** The token of the name `label` under `ending`. */
export const tokenOf = (label: string, ending: string): Uint8Array => derived([V1, utf8ToBytes('sld'), sha256(utf8ToBytes(ending)), sha256(utf8ToBytes(label))])
/** The account that holds the version of a name's records. */
export const propertiesOf = (token: Uint8Array): Uint8Array => derived([V1, utf8ToBytes('domain_properties'), token])
/** The account of the record `key` in the records of `version`. */
export const recordOf = (token: Uint8Array, version: bigint, key: string): Uint8Array => derived([V1, utf8ToBytes('record'), u64(version), token, sha256(utf8ToBytes(key))])

interface Account { readonly owner: string, readonly data: Uint8Array }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The accounts at `addresses`, null for one that is not there. */
async function accountsAt (ask: Ask, addresses: readonly Uint8Array[]): Promise<ReadonlyArray<Account | null>> {
  const result = await ask('getMultipleAccounts', [addresses.map((address) => base58.encode(address)), { encoding: 'base64', commitment: 'confirmed' }])
  const value = isObject(result) ? result['value'] : undefined
  if (!Array.isArray(value) || value.length !== addresses.length) throw new Error('another number of accounts')
  return value.map((each: unknown) => {
    if (each === null) return null
    const { owner, data } = isObject(each) ? each : {}
    if (typeof owner !== 'string' || !Array.isArray(data) || typeof data[0] !== 'string' || data[1] !== 'base64') throw new Error('not an account')
    return { owner, data: base64.decode(data[0]) }
  })
}

const isKind = (account: Account, kind: Uint8Array): boolean => account.owner === PROGRAM && kind.every((byte, index) => account.data[index] === byte)
const viewOf = (data: Uint8Array): DataView => new DataView(data.buffer, data.byteOffset, data.byteLength)

/** The text a record's account holds: a length and that many bytes. What follows is left over from a longer value and is no part of it. */
function textIn (account: Account): string {
  if (!isKind(account, RECORD_KIND)) throw new Error('not a record')
  const length = viewOf(account.data).getUint32(8, true)
  if (12 + length > account.data.length) throw new Error('a record cut short')
  return new TextDecoder('utf-8', { fatal: true }).decode(account.data.subarray(12, 12 + length))
}

/** One server's reading of a name on Solana: its records, or null when nobody holds it. A name has two labels there; one with more is nobody's. */
export const readSolana = (labels: readonly string[]) => async (ask: Ask): Promise<Held | null> => {
  const [label, ending, ...more] = labels
  if (label === undefined || ending === undefined || more.length > 0) return null
  const token = tokenOf(label, ending)
  const recordsAt = (version: bigint): readonly Uint8Array[] => KEYS.map((key) => recordOf(token, version, key))
  // Records nobody has cleared are of version 0, so one request answers most names.
  const [mint, properties, ...first] = await accountsAt(ask, [token, propertiesOf(token), ...recordsAt(0n)])
  if (mint === null || mint === undefined) return null
  if (mint.owner !== TOKEN_PROGRAM || mint.data.length < SUPPLY_AT + 8) throw new Error('not a token')
  if (viewOf(mint.data).getBigUint64(SUPPLY_AT, true) !== 1n) return null
  if (properties === null || properties === undefined || !isKind(properties, PROPERTIES_KIND) || properties.data.length < 24) throw new Error('not a name')
  // The program keeps an expired name's records, and its holder no longer holds it: on the other chains it reads as nobody's too.
  const expires = viewOf(properties.data).getBigUint64(EXPIRES_AT, true)
  if (expires !== 0n && expires <= BigInt(Math.floor(Date.now() / 1000))) return null
  const version = viewOf(properties.data).getBigUint64(VERSION_AT, true)
  const records = version === 0n ? first : await accountsAt(ask, recordsAt(version))
  return Object.fromEntries(KEYS.flatMap((key, index) => {
    const account = records[index]
    const text = account === null || account === undefined ? '' : textIn(account)
    return text === '' ? [] : [[key, text]]
  }))
}

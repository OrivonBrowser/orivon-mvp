// The facts of typed data: the permits that hand over a token (EIP-2612, DAI's, Permit2's) named as what they do, and
// for any other request a summary of its fields. Only fields the request's types declare are read, which are exactly
// the fields the signing digest covers (eth-typed-data.ts).
import { parseAddress, toChecksumAddress } from '../sign-payloads/eth-address.js'
import { integerValue } from '../sign-payloads/eth-typed-data.js'
import type { JsonObject, JsonValue, TypedData, TypedField } from '../sign-payloads/eth-typed-data.js'
import { UNLIMITED_AMOUNT, UNLIMITED_PERMIT2_AMOUNT } from './eth-calldata.js'
import { clip, formatUnits, quoted, shortAddress, utcTime } from './eth-facts.js'
import type { EthReading, FactRow } from './eth-facts.js'
import { chainName, knownToken, PERMIT2 } from './eth-known.js'

const MAX_ROWS = 6
const MAX_VALUE_SHOWN = 48
/** A `bytesN` value is at most 32 bytes, 66 characters as written, and is drawn whole. */
const MAX_FIXED_BYTES_SHOWN = 66
const MAX_DEPTH = 3
const MAX_ITEMS_SHOWN = 3
/** The most tokens of a permit that get rows of their own: two rows each, well inside the sheet's 80. Past it the sheet says how many are left and asks at the top. */
const MAX_GRANTS_SHOWN = 30

const isObject = (value: JsonValue | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

const fieldsOf = (data: TypedData, type: string): readonly TypedField[] => data.types.get(type) ?? []
const hasShape = (data: TypedData, type: string, shape: ReadonlyArray<readonly [string, string]>): boolean => {
  const fields = fieldsOf(data, type)
  return fields.length === shape.length && shape.every(([name, kind]) => fields.some((field) => field.name === name && (kind === 'uint' ? /^uint\d+$/.test(field.type) : field.type === kind)))
}

/** A struct of exactly `shape` and one more field, as a Permit2 request carries its `witness`. */
const hasShapePlusOne = (data: TypedData, type: string, shape: ReadonlyArray<readonly [string, string]>): boolean => {
  const fields = fieldsOf(data, type)
  return fields.length === shape.length + 1 && shape.every(([name, kind]) => fields.some((field) => field.name === name && (kind === 'uint' ? /^uint\d+$/.test(field.type) : field.type === kind)))
}

function addressOf (value: JsonValue | undefined): string | null {
  const bytes = parseAddress(value)
  return bytes === null ? null : toChecksumAddress(bytes)
}

/** `value` as a row draws it: cut where it is long, and then saying how long it is. */
function cutText (value: string, inQuotes: boolean, max: number): { text: string, cut: boolean } {
  const { text, cut } = clip(value, max, inQuotes)
  const drawn = inQuotes ? `"${text}"` : text
  return { text: cut ? `${drawn} (${[...value].length.toString()} characters in all)` : drawn, cut }
}

function atomText (type: string, value: JsonValue | undefined): { text: string, cut: boolean } {
  const whole = (text: string): { text: string, cut: boolean } => ({ text, cut: false })
  if (type === 'address') return whole(addressOf(value) ?? 'invalid')
  if (type === 'string') return typeof value === 'string' ? cutText(value, true, MAX_VALUE_SHOWN) : whole('invalid')
  if (type === 'bool') return whole(value === true ? 'yes' : 'no')
  if (type.startsWith('bytes')) return typeof value === 'string' ? cutText(value, false, type === 'bytes' ? MAX_VALUE_SHOWN : MAX_FIXED_BYTES_SHOWN) : whole('invalid')
  return whole(integerValue(type, value)?.toString() ?? 'invalid')
}

/** Rows read so far, how many values the sheet had no room for, and how many are drawn only in part. */
interface Described { readonly rows: FactRow[], skipped: number, cut: number }

function addRow (out: Described, row: FactRow): boolean {
  if (out.rows.length >= MAX_ROWS) { out.skipped += 1; return false }
  out.rows.push(row)
  return true
}

/** The fields of a struct as rows named by their path; the request has been read whole already, so every value fits its type. Whatever does not fit the sheet is counted. */
function describe (data: TypedData, type: string, value: JsonValue | undefined, path: string, depth: number, out: Described): void {
  const array = /^(.+)\[[0-9]*\]$/.exec(type)
  if (array !== null) {
    const items = Array.isArray(value) ? (value as readonly JsonValue[]) : []
    items.slice(0, MAX_ITEMS_SHOWN).forEach((item, index) => { describe(data, array[1] as string, item, `${path}[${index.toString()}]`, depth, out) })
    if (items.length > MAX_ITEMS_SHOWN) {
      out.skipped += items.length - MAX_ITEMS_SHOWN
      if (out.rows.length < MAX_ROWS) out.rows.push({ label: path, value: `${items.length.toString()} entries in all` })
    }
    return
  }
  if (data.types.has(type)) {
    if (depth >= MAX_DEPTH || !isObject(value)) { if (addRow(out, { label: path, value: '(nested)' })) out.skipped += 1; return }
    for (const field of fieldsOf(data, type)) describe(data, field.type, value[field.name], `${path}.${field.name}`, depth + 1, out)
    return
  }
  const atom = atomText(type, value)
  if (addRow(out, { label: path, value: atom.text }) && atom.cut) out.cut += 1
}

function domainRows (data: TypedData): { rows: FactRow[], chainId: bigint | null, contract: string | null, name: string | null, warnings: string[] } {
  const chainId = integerValue('uint256', data.domain.chainId)
  const contract = addressOf(data.domain.verifyingContract)
  const name = typeof data.domain.name === 'string' ? data.domain.name : null
  const rows: FactRow[] = [{ label: 'Network', value: chainId === null ? 'none named' : chainName(chainId) }]
  if (contract !== null) rows.push({ label: 'Contract', value: contract })
  return { rows, chainId, contract, name, warnings: chainId === null ? ['It names no network, so it is good on every network'] : [] }
}

/** `expiration` is how long a Permit2 allowance lasts, which is not the same as how long the signature is good. */
interface Grant { readonly token: string, readonly amount: bigint, readonly limit: bigint, readonly expiration?: bigint }

type Network = ReturnType<typeof domainRows>

const LAST_DATE = 8_640_000_000_000n
const allowedUntil = (expiration: bigint): string => expiration === 0n ? 'this block only' : expiration > LAST_DATE ? 'no end date' : utcTime(expiration)

/** `via` is how the token is handed over: a signature transfer is used once and changes no allowance, so a zero in it revokes nothing. */
function permitReading (grants: readonly Grant[], spender: string, deadline: string, via: 'token' | 'allowance' | 'transfer', network: Network): EthReading {
  const chain = network.chainId ?? 0n
  const amountOf = (grant: Grant): string => {
    const known = knownToken(chain, grant.token)
    return known === undefined ? `${grant.amount.toString()} (smallest units)` : `${formatUnits(grant.amount, known.decimals)} ${known.symbol}`
  }
  const unlimited = grants.some((grant) => grant.amount >= grant.limit)
  const revoking = via !== 'transfer' && grants.every((grant) => grant.amount === 0n)
  const rows: FactRow[] = [...network.rows, { label: 'Spender', value: spender }]
  const shown = grants.slice(0, MAX_GRANTS_SHOWN)
  for (const grant of shown) rows.push({ label: `Allows (${shortAddress(grant.token)})`, value: grant.amount >= grant.limit ? 'no limit' : amountOf(grant) })
  for (const grant of shown) {
    if (grant.expiration !== undefined) rows.push({ label: grants.length > 1 ? `Allowed until (${shortAddress(grant.token)})` : 'Allowed until', value: allowedUntil(grant.expiration) })
  }
  rows.push({ label: 'Signature good until', value: deadline })
  const warnings = [...network.warnings]
  const hidden = grants.length - shown.length
  if (hidden > 0) warnings.push(`${hidden.toString()} more tokens are not shown`)
  if (grants.some((grant) => grant.amount > 0n && grant.expiration !== undefined && grant.expiration > LAST_DATE)) warnings.push(`${shortAddress(spender)} keeps this allowance with no end date`)
  if (via !== 'token' && network.contract !== PERMIT2) warnings.push(`It names ${network.contract ?? 'no contract'}, which is not the Permit2 contract`)
  const first = grants[0] as Grant
  const what = grants.length > 1 ? `${grants.length.toString()} kinds of token` : knownToken(chain, first.token)?.symbol ?? shortAddress(first.token)
  if (unlimited) warnings.push(`Unlimited approval: ${shortAddress(spender)} can take every ${what} you hold now or get later`)
  const headline = unlimited
    ? `Let ${shortAddress(spender)} spend all your ${what}, with no limit`
    : revoking
      ? `Stop ${shortAddress(spender)} from spending your ${what}`
      : `Let ${shortAddress(spender)} spend up to ${grants.length > 1 ? `${grants.length.toString()} kinds of token` : amountOf(first)}`
  return {
    kind: revoking ? 'revoke' : 'permit', headline, rows, warnings, spender, ...(unlimited ? { unlimited: true as const } : {}), ...(hidden > 0 ? { severe: true as const } : {}),
    ...(network.contract === null ? {} : { contract: network.contract }),
    ...(network.chainId === null || network.chainId > BigInt(Number.MAX_SAFE_INTEGER) ? {} : { chainId: Number(network.chainId) })
  }
}

/** The grants a list of `{ token, amount }` objects holds, or null when one is not that. */
function grantsOf (list: readonly JsonValue[], amountType: string, limit: bigint, withExpiration = false): Grant[] | null {
  const grants: Grant[] = []
  for (const item of list) {
    const token = isObject(item) ? addressOf(item.token) : null
    const amount = isObject(item) ? integerValue(amountType, item.amount) : null
    const expiration = withExpiration && isObject(item) ? integerValue('uint48', item.expiration) : undefined
    if (token === null || amount === null || expiration === null) return null
    grants.push({ token, amount, limit, ...(expiration === undefined ? {} : { expiration }) })
  }
  return grants.length === 0 ? null : grants
}

const asList = (value: JsonValue | undefined, single: boolean): readonly JsonValue[] => single ? (value === undefined ? [] : [value]) : Array.isArray(value) ? (value as readonly JsonValue[]) : []

function readPermit (data: TypedData, network: Network): EthReading | null {
  const { message, primaryType } = data
  const token = network.contract
  const address = (name: string): ReadonlyArray<readonly [string, string]> => [[name, 'address']]
  if (primaryType === 'Permit' && token !== null && hasShape(data, 'Permit', [...address('owner'), ...address('spender'), ['value', 'uint'], ['nonce', 'uint'], ['deadline', 'uint']])) {
    const spender = addressOf(message.spender)
    const value = integerValue('uint256', message.value)
    const deadline = integerValue('uint256', message.deadline)
    return spender === null || value === null || deadline === null ? null : permitReading([{ token, amount: value, limit: UNLIMITED_AMOUNT }], spender, utcTime(deadline), 'token', network)
  }
  if (primaryType === 'Permit' && token !== null && hasShape(data, 'Permit', [...address('holder'), ...address('spender'), ['nonce', 'uint'], ['expiry', 'uint'], ['allowed', 'bool']])) {
    const spender = addressOf(message.spender)
    const expiry = integerValue('uint256', message.expiry)
    if (spender === null || expiry === null || typeof message.allowed !== 'boolean') return null
    return permitReading([{ token, amount: message.allowed ? UNLIMITED_AMOUNT : 0n, limit: UNLIMITED_AMOUNT }], spender, expiry === 0n ? 'no deadline' : utcTime(expiry), 'token', network)
  }
  const allowance: ReadonlyArray<readonly [string, string]> = [['token', 'address'], ['amount', 'uint'], ['expiration', 'uint'], ['nonce', 'uint']]
  const take: ReadonlyArray<readonly [string, string]> = [['token', 'address'], ['amount', 'uint']]
  for (const [name, single] of [['PermitSingle', true], ['PermitBatch', false]] as const) {
    if (primaryType !== name || !hasShape(data, 'PermitDetails', allowance) || !hasShape(data, name, [['details', single ? 'PermitDetails' : 'PermitDetails[]'], ...address('spender'), ['sigDeadline', 'uint']])) continue
    const grants = grantsOf(asList(message.details, single), 'uint160', UNLIMITED_PERMIT2_AMOUNT, true)
    const spender = addressOf(message.spender)
    const deadline = integerValue('uint256', message.sigDeadline)
    return grants === null || spender === null || deadline === null ? null : permitReading(grants, spender, utcTime(deadline), 'allowance', network)
  }
  for (const [name, single] of [['PermitTransferFrom', true], ['PermitBatchTransferFrom', false]] as const) {
    if (primaryType !== name || !hasShape(data, 'TokenPermissions', take) || !hasShape(data, name, [['permitted', single ? 'TokenPermissions' : 'TokenPermissions[]'], ...address('spender'), ['nonce', 'uint'], ['deadline', 'uint']])) continue
    const grants = grantsOf(asList(message.permitted, single), 'uint256', UNLIMITED_AMOUNT)
    const spender = addressOf(message.spender)
    const deadline = integerValue('uint256', message.deadline)
    return grants === null || spender === null || deadline === null ? null : permitReading(grants, spender, utcTime(deadline), 'transfer', network)
  }
  // The same transfer permit with a witness: the extra struct is what the spender must prove at the transfer, and this sheet cannot read it.
  for (const [name, single] of [['PermitWitnessTransferFrom', true], ['PermitBatchWitnessTransferFrom', false]] as const) {
    const base: ReadonlyArray<readonly [string, string]> = [['permitted', single ? 'TokenPermissions' : 'TokenPermissions[]'], ...address('spender'), ['nonce', 'uint'], ['deadline', 'uint']]
    if (primaryType !== name || !hasShape(data, 'TokenPermissions', take) || !hasShapePlusOne(data, name, base)) continue
    const grants = grantsOf(asList(message.permitted, single), 'uint256', UNLIMITED_AMOUNT)
    const spender = addressOf(message.spender)
    const deadline = integerValue('uint256', message.deadline)
    if (grants === null || spender === null || deadline === null) return null
    const reading = permitReading(grants, spender, utcTime(deadline), 'transfer', network)
    return { ...reading, warnings: [...reading.warnings, 'It also signs a witness that the browser cannot read'] }
  }
  return null
}

/** The facts of typed data: a permit named as what it does, or a summary of the request. */
export function typedDataReading (data: TypedData): EthReading {
  const network = domainRows(data)
  const permit = readPermit(data, network)
  if (permit !== null) return permit
  const rows = [...network.rows]
  const fields: Described = { rows: [], skipped: 0, cut: 0 }
  describe(data, data.primaryType, data.message, data.primaryType, 0, fields)
  rows.push(...fields.rows)
  const app = network.name === null ? 'an app with no name' : quoted(network.name, 40)
  return {
    kind: 'typed-data', headline: `Sign ${quoted(data.primaryType, 40)} for ${app}`, rows,
    warnings: [
      ...network.warnings, 'The browser cannot say what this does: read the fields shown before you sign',
      ...fields.skipped > 0 ? [`${fields.skipped.toString()} signed fields are not shown here`] : [],
      ...fields.cut > 0 ? [`Part of the signed text is not shown: ${fields.cut.toString()} values are cut short`] : []
    ],
    ...(network.contract === null ? {} : { contract: network.contract }),
    ...(network.chainId === null || network.chainId > BigInt(Number.MAX_SAFE_INTEGER) ? {} : { chainId: Number(network.chainId) })
  }
}

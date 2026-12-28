// The `contracts` member of a name resolver (contracts/integrations.ts carries the meaning): read into exactly the members the contract names,
// each of the shape it has there. This is the form only. Whether a contract may be declared, and whether the chain bears it out, is the
// install's to decide (src/main/integrations/name-call-check.ts and src/main/integrations/conformance-at-install.ts), so a refusal there reads in
// words and none of its limits is restated here.
import type { NameCallArg, NameCallRead, NameCallShape } from '../../contracts/index.js'
import { MAX_LIST, compact, present, skip } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, extraKey, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads these lists against `contracts/integrations.ts`. */
export const NAME_CALL_CONTRACT_KEYS = ['chainId', 'address', 'codeHash', 'implementation', 'namespace', 'functions']
export const NAME_CALL_FUNCTION_KEYS = ['signature', 'shape', 'args', 'now', 'nameOf']
export const NAME_CALL_READ_KEYS = ['signature', 'args', 'returns']
const IMPLEMENTATION_KEYS = ['address', 'codeHash']
const ARG_KEYS = ['role', 'as']

/** Each table has a row for every member of the contract's own union, so a member added there fails to compile until this reader learns it. */
const SHAPES: Readonly<Record<NameCallShape, null>> = {
  'claim-name': null, 'give-name': null, 'set-record': null, 'clear-record': null, 'set-manager': null, 'clear-manager': null,
  'set-primary': null, 'clear-primary': null, 'prepare-wrap': null, wrap: null, unwrap: null
}
const ROLES: Readonly<Record<NameCallArg['role'], null>> = { name: null, key: null, account: null, token: null, value: null }
const NAME_KINDS: Readonly<Record<Extract<NameCallArg, { role: 'name' }>['as'], null>> = { 'label-bytes32': null, namehash: null, 'dns-name': null, 'name-string': null }
const VALUE_KINDS: Readonly<Record<Extract<NameCallArg, { role: 'value' }>['as'], null>> = { address: null, text: null, contenthash: null, bytes32: null }
const READ_ARGS: Readonly<Record<NameCallRead['args'][number], null>> = { name: null, key: null, signer: null, token: null }
const READ_RETURNS: Readonly<Record<NameCallRead['returns'], null>> = { address: null, text: null, contenthash: null, bytes32: null, 'label-bytes32': null, 'dns-name': null, 'name-string': null }

const ENDING = /^\.[a-z0-9-]{1,63}$/
const SIGNATURE = /^[\x21-\x7e]{1,256}$/
const MAX_ARGS = 8
const MAX_READ_ARGS = 4

export function strict (value: unknown, at: string, keys: readonly string[]): Fields {
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const extra = extraKey(value, keys)
  if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
  return value
}

export function text (raw: Fields, at: string, key: string, pattern: RegExp, expected: string): string {
  const value = present(raw, key)
  if (typeof value !== 'string' || !pattern.test(value)) reject(`${at}.${key} must be ${expected}, got ${describeValue(value)}`)
  return value
}

const lowerHex = (raw: Fields, at: string, key: string, digits: number): string =>
  text(raw, at, key, new RegExp(`^0x[0-9a-f]{${String(digits)}}$`), `0x and ${String(digits)} lower-case hexadecimal digits`)

/** A word this Orivon knows; one it does not is a member a later Orivon added, so the entry is skipped. */
function oneOf<T extends string> (raw: Fields, at: string, key: string, known: Readonly<Record<T, null>>): T {
  const value = present(raw, key)
  if (typeof value !== 'string') reject(`${at}.${key} must be a string, got ${describeValue(value)}`)
  if (!Object.hasOwn(known, value)) skip(`${at}.${key} is not one this Orivon reads: ${describeValue(value)}`)
  return value as T
}

export function listOf (raw: Fields, at: string, key: string, max: number, required: boolean): readonly unknown[] | undefined {
  const value = present(raw, key)
  if (value === undefined) return required ? reject(`${at}.${key} is required`) : undefined
  if (!Array.isArray(value)) return reject(`${at}.${key} must be an array, got ${describeValue(value)}`)
  if (value.length > max) reject(`${at}.${key} has ${String(value.length)} entries, more than the ${String(max)} this Orivon takes in a manifest`)
  return value
}

function readArg (value: unknown, at: string): Fields {
  const arg = strict(value, at, ARG_KEYS)
  const role = oneOf(arg, at, 'role', ROLES)
  if (role !== 'name' && role !== 'value') {
    if (present(arg, 'as') !== undefined) reject(`${at}.as only goes with the parts "name" and "value"`)
    return { role }
  }
  return { role, as: role === 'name' ? oneOf(arg, at, 'as', NAME_KINDS) : oneOf(arg, at, 'as', VALUE_KINDS) }
}

function readRead (value: unknown, at: string): Fields {
  const read = strict(value, at, NAME_CALL_READ_KEYS)
  const args = (listOf(read, at, 'args', MAX_READ_ARGS, true) ?? []).map((ref, index) => {
    if (typeof ref !== 'string') return reject(`${at}.args[${String(index)}] must be a string, got ${describeValue(ref)}`)
    if (!Object.hasOwn(READ_ARGS, ref)) skip(`${at}.args[${String(index)}] is not one this Orivon reads: ${describeValue(ref)}`)
    return ref
  })
  return { signature: text(read, at, 'signature', SIGNATURE, 'a function signature of at most 256 visible characters'), args, returns: oneOf(read, at, 'returns', READ_RETURNS) }
}

function readFunction (value: unknown, at: string): Fields {
  const declared = strict(value, at, NAME_CALL_FUNCTION_KEYS)
  const now = present(declared, 'now')
  const nameOf = present(declared, 'nameOf')
  return compact({
    signature: text(declared, at, 'signature', SIGNATURE, 'a function signature of at most 256 visible characters'),
    shape: oneOf(declared, at, 'shape', SHAPES),
    args: (listOf(declared, at, 'args', MAX_ARGS, true) ?? []).map((arg, index) => readArg(arg, `${at}.args[${String(index)}]`)),
    now: now === undefined ? undefined : readRead(now, `${at}.now`),
    nameOf: nameOf === undefined ? undefined : readRead(nameOf, `${at}.nameOf`)
  })
}

function readContract (value: unknown, at: string): Fields {
  const declared = strict(value, at, NAME_CALL_CONTRACT_KEYS)
  const chainId = present(declared, 'chainId')
  if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId < 1) reject(`${at}.chainId must be a whole number from 1, got ${describeValue(chainId)}`)
  const behind = present(declared, 'implementation')
  const implementation = behind === undefined ? undefined : strict(behind, `${at}.implementation`, IMPLEMENTATION_KEYS)
  return compact({
    chainId,
    address: lowerHex(declared, at, 'address', 40),
    codeHash: lowerHex(declared, at, 'codeHash', 64),
    implementation: implementation === undefined ? undefined : { address: lowerHex(implementation, `${at}.implementation`, 'address', 40), codeHash: lowerHex(implementation, `${at}.implementation`, 'codeHash', 64) },
    namespace: text(declared, at, 'namespace', ENDING, 'a dot and a lower-case label such as ".sol"'),
    functions: (listOf(declared, at, 'functions', MAX_LIST, true) ?? []).map((one, index) => readFunction(one, `${at}.functions[${String(index)}]`))
  })
}

/** The contracts of the entry at `path`, or undefined when it declares none. An empty list is refused: omit the member instead. */
export function readNameCallContracts (raw: Fields, path: string): readonly Fields[] | undefined {
  const list = listOf(raw, path, 'contracts', MAX_LIST, false)
  if (list === undefined) return undefined
  if (list.length === 0) reject(`${path}.contracts must not be empty when present -- omit the field instead`)
  return list.map((entry, index) => readContract(entry, `${path}.contracts[${String(index)}]`))
}

// The shape of a page's `use.*` control messages, checked before anything is routed or asked. A page names codes,
// a function and arguments; the origin and the deadline are the browser's (see ./README.md section Design notes).

import { USE_LIMITS } from '../../contracts/index.js'
import { isUsableName } from '../../standards/type-spec.js'
import { isGroupId, parseStandardCode } from '../policy/standard-code.js'

/**
 * `use.request`: the codes asked for, and the groups the page narrowed the request to. `ask: false` answers from what the site already
 * holds and opens no question; it is the one value the field takes, because asking is what its absence does.
 */
export interface UseRequestParams { readonly codes: readonly string[], readonly groups?: readonly string[], readonly ask?: false }
/** `use.call`: one function of one code, with its arguments. No deadline, caller or origin: the browser sets those. */
export interface UseCallParams { readonly code: string, readonly fn: string, readonly args: readonly unknown[] }
/** `use.cancel`: the id of the page's own pending `use.call` or `use.stream` request, or of a stream it has open, as `net.cancel` names a dial. */
export interface UseCancelParams { readonly requestId: string }
/** `use.next`: the id of the `use.stream` request that opened the stream to read from. */
export type UseNextParams = UseCancelParams

const MAX_GROUPS = 16
const MAX_ARGS = 16
/** More values than any call the type language can describe carries. */
const MAX_NODES = 65_536
const MAX_DEPTH = 32
const SCALAR_BYTES = 8

function hasOnly (payload: object, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(payload).every((key) => typeof key === 'string' && allowed.includes(key))
}

function isRecord (payload: unknown): payload is Record<string, unknown> {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
}

export function isUseRequestParams (payload: unknown): payload is UseRequestParams {
  if (!isRecord(payload) || !hasOnly(payload, ['codes', 'groups', 'ask'])) return false
  const { codes, groups, ask } = payload
  if (Object.hasOwn(payload, 'ask') && ask !== false) return false
  if (!Array.isArray(codes) || codes.length === 0 || codes.length > USE_LIMITS.codesPerCall) return false
  if (!codes.every((code) => typeof code === 'string' && parseStandardCode(code) !== null)) return false
  if (groups === undefined) return true
  return Array.isArray(groups) && groups.length > 0 && groups.length <= MAX_GROUPS && groups.every((group) => typeof group === 'string' && isGroupId(group))
}

export function isUseCallParams (payload: unknown): payload is UseCallParams {
  if (!isRecord(payload) || !hasOnly(payload, ['code', 'fn', 'args'])) return false
  const { code, fn, args } = payload
  if (typeof code !== 'string' || parseStandardCode(code) === null || !isUsableName(fn)) return false
  if (!Array.isArray(args) || args.length > MAX_ARGS) return false
  return measureClonedBytes(args, USE_LIMITS.callPayloadBytes) !== null
}

export function isUseCancelParams (payload: unknown): payload is UseCancelParams {
  return isRecord(payload) && hasOnly(payload, ['requestId']) && typeof payload.requestId === 'string'
}

export const isUseNextParams: (payload: unknown) => payload is UseNextParams = isUseCancelParams

interface Pending { readonly value: unknown, readonly depth: number }

function isPlainObject (value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

/**
 * The bytes `value` carries, or null when it is more than a structured clone of plain data worth `budget` bytes: too big
 * (a byte view counts as the whole buffer behind it), too many values, too deep, a cycle or a value reached twice (a shared
 * structure would be walked once per path), or anything the clone could not have produced. Iterative, with the node count
 * and the length of an array charged before the array is walked, so the walk costs no more than `MAX_NODES` steps whatever
 * the page sent.
 */
export function measureClonedBytes (value: unknown, budget: number): number | null {
  const seen = new Set<object>()
  const buffers = new Set<ArrayBufferLike>()
  const stack: Pending[] = [{ value, depth: 0 }]
  let bytes = 0
  let nodes = 0
  while (stack.length > 0) {
    const { value: current, depth } = stack.pop() as Pending
    nodes += 1
    if (nodes > MAX_NODES) return null
    if (typeof current === 'string') {
      // A string is at least one byte per character, so a long one is refused before it is counted.
      if (current.length > budget) return null
      bytes += Buffer.byteLength(current, 'utf8')
    } else if (typeof current === 'number' || typeof current === 'bigint') {
      bytes += SCALAR_BYTES
    } else if (typeof current === 'boolean' || current === null || current === undefined) {
      bytes += 1
    } else if (typeof current === 'object') {
      if (depth > MAX_DEPTH || seen.has(current)) return null
      seen.add(current)
      if (ArrayBuffer.isView(current)) {
        // A structured clone carries the whole buffer behind a view, not the window it shows: that is what counts, once however many views share it.
        if (!buffers.has(current.buffer)) {
          buffers.add(current.buffer)
          bytes += current.buffer.byteLength
        }
      } else if (Array.isArray(current)) {
        nodes += current.length
        if (nodes > MAX_NODES) return null
        // A structured clone keeps named properties on an array; only the indices are walked, so one is refused here.
        if (Object.getPrototypeOf(current) !== Array.prototype || Reflect.ownKeys(current).length !== current.length + 1) return null
        for (let index = 0; index < current.length; index += 1) {
          if (!Object.hasOwn(current, index)) return null
          stack.push({ value: (Object.getOwnPropertyDescriptor(current, index) as PropertyDescriptor).value as unknown, depth: depth + 1 })
        }
      } else if (isPlainObject(current)) {
        const keys = Reflect.ownKeys(current)
        nodes += keys.length
        if (nodes > MAX_NODES) return null
        for (const key of keys) {
          const descriptor = Object.getOwnPropertyDescriptor(current, key)
          if (typeof key !== 'string' || descriptor === undefined || !('value' in descriptor)) return null
          bytes += Buffer.byteLength(key, 'utf8')
          if (bytes > budget) return null
          stack.push({ value: descriptor.value as unknown, depth: depth + 1 })
        }
      } else return null
    } else return null
    if (bytes > budget) return null
  }
  return bytes
}

/** The fields of a `call` answer, exactly one of which is set, by the name of the code that defines it. */
const CALL_ANSWER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  ETH_NET: ['data', 'revert', 'offchainLookup'],
  SEPOLIA_NET: ['data', 'revert', 'offchainLookup'],
  HOODI_NET: ['data', 'revert', 'offchainLookup'],
  GNOSIS_NET: ['data', 'revert']
}

/**
 * True when a result that passed its declared shape still breaks a rule the type language cannot state: the answer of
 * `call` of `ETH_NET_0_1`, `SEPOLIA_NET_0_1`, `HOODI_NET_0_1` or `GNOSIS_NET_0_1` (any profile, defined by Orivon) sets exactly one of its answer fields:
 * `data`, `revert` and, for Ethereum, `offchainLookup`.
 */
export function answerRuleBroken (code: string, fn: string, value: unknown): boolean {
  const parsed = parseStandardCode(code)
  if (parsed === null || parsed.major !== 0 || parsed.minor !== 1 || parsed.definer !== undefined || fn !== 'call') return false
  const fields = Object.hasOwn(CALL_ANSWER_FIELDS, parsed.name) ? CALL_ANSWER_FIELDS[parsed.name] : undefined
  if (fields === undefined) return false
  if (!isRecord(value)) return true
  return fields.filter((field) => value[field] !== null && value[field] !== undefined).length !== 1
}

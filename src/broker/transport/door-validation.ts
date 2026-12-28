// The shape of a page door's control messages (`door.request`, `door.wait`), checked before anything is asked or called. A page names a door the browser drew, one of its
// functions and the arguments; the origin, the caller and every deadline are the browser's.

import { measureClonedBytes } from './use-validation.js'

/** One call of a door's function. */
export interface DoorRequest {
  readonly door: string
  readonly method: string
  readonly args: readonly unknown[]
}

/** A wait for the events of one door. */
export interface DoorWait {
  readonly door: string
}

const MAX_DOOR = 129
const MAX_METHOD = 129
/** The largest honest call: a PSBT of 256 KiB as base64, or typed data and calldata. */
const MAX_ARGS_BYTES = 360_000
const MAX_ARGS = 8

const isName = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max
const hasOnly = (value: object, allowed: readonly string[]): boolean => Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export function isDoorRequest (payload: unknown): payload is DoorRequest {
  if (!isRecord(payload) || !hasOnly(payload, ['door', 'method', 'args'])) return false
  const { door, method, args } = payload
  return isName(door, MAX_DOOR) && isName(method, MAX_METHOD) && Array.isArray(args) && args.length <= MAX_ARGS && measureClonedBytes(args, MAX_ARGS_BYTES) !== null
}

export function isDoorWait (payload: unknown): payload is DoorWait {
  return isRecord(payload) && hasOnly(payload, ['door']) && isName(payload['door'], MAX_DOOR)
}

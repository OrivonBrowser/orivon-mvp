// The primitive checks every shape check of a message from the verifier host is made of: what a value is before a field of it is read. A host that
// is a separate process sends untrusted values, so each is checked by type and bound here and by the message's own rules in `host-messages.ts`.

import { MAX_PROVIDER_HANDLES, PROVIDER_HANDLE_PATTERN } from '../../protocols/verifier-host/protocol.js'
import { DECIMAL } from './verifier-store.js'

export function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** A count that cannot be negative or fractional; a hostile host cannot make main hold a huge or odd number. */
export function isCount (value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function isDecimal (value: unknown): value is string {
  return typeof value === 'string' && DECIMAL.test(value)
}

export function isReadonlyArray<T> (value: unknown, item: (v: unknown) => v is T): value is readonly T[] {
  return Array.isArray(value) && value.every(item)
}

/** The handles main gave the providers a resolver's own reads went through: none past a list's worth, each in the form main gives one. */
export const isNodeHandles = (value: unknown): value is readonly string[] => Array.isArray(value) && value.length <= MAX_PROVIDER_HANDLES && value.every((handle) => typeof handle === 'string' && PROVIDER_HANDLE_PATTERN.test(handle))

export function isShortString (value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

/** The tunnel a call's website lives in, in the form main takes: one of the three a website can have, or none. Main checks the form and no more; a host that is honest names the route of a load as the connection the load arrived on has it. */
export const isCallRoute = (value: unknown): boolean => value === undefined || value === 'nym' || value === 'socks5' || value === 'integration'

// The check a reply to "what becomes of this host" passes before main believes it: the host is a separate process, so the outcome is read field by field,
// an address is held to the form an address record is written in, and a stop names a reason the page of a stop is made from.

import { ipv4Text, ipv6Text, MAX_ADDRESS_RECORDS } from '../../protocols/verifier-host/address-records.js'
import type { NameOutcome } from '../../protocols/name-outcome.js'
import { isRecord } from './host-message-guards.js'

const STOP_REASONS: ReadonlySet<unknown> = new Set(['invalid-name', 'not-found', 'unsupported', 'not-synced', 'unverifiable', 'unavailable', 'stopped', 'revoked'])

/** Whether `value` is an outcome the chain can end in. An `address` outcome holds at least one and at most `MAX_ADDRESS_RECORDS` addresses, each in its one spelling; whether one is public is for the front to check before it dials. */
export function isNameOutcome (value: unknown): value is NameOutcome {
  if (!isRecord(value)) return false
  switch (value['kind']) {
    case 'content': case 'engine': return true
    case 'address': {
      const { addresses } = value
      return Array.isArray(addresses) && addresses.length > 0 && addresses.length <= MAX_ADDRESS_RECORDS && addresses.every((address) => ipv4Text(address) === address || ipv6Text(address) === address)
    }
    case 'stop': return STOP_REASONS.has(value['reason'])
    default: return false
  }
}

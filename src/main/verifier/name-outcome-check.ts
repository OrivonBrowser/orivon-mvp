// The checks a reply to "what becomes of this host" passes before main believes it. The host is a separate process, so the outcome is read field by field, an
// address is held to the form an address record is written in, and a stop names a reason the page of a stop is made from (`isNameOutcome`); and what it says
// is checked against the groups main sent it (`outcomeFits`), since a host that lies must not be able to send a name to DNS or to an address of its choosing.

import { ipv4Text, ipv6Text, MAX_ADDRESS_RECORDS } from '../../protocols/verifier-host/address-records.js'
import { spellHost } from '../../protocols/verifier-host/host-spelling.js'
import type { NameChainEntry } from '../../protocols/verifier-host/protocol.js'
import { ADDRESS_NAMES_CODE, isEngineEntry } from '../../protocols/verifier-host/protocol.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import type { NameOutcome } from '../../protocols/name-outcome.js'
import { isNodeHandles, isRecord } from './host-message-guards.js'

const STOP_REASONS: ReadonlySet<unknown> = new Set(['invalid-name', 'not-found', 'unsupported', 'not-synced', 'unverifiable', 'unavailable', 'stopped', 'revoked'])

/**
 * Whether `value` is an outcome the chain can end in. An `address` outcome holds at least one and at most `MAX_ADDRESS_RECORDS` addresses, each in its one spelling; whether one is public is for the front to
 * check before it dials. It may name, as `provedBy`, the providers its resolver's reads went through, in the form main gives their handles and no more of them than a list holds.
 */
export function isNameOutcome (value: unknown): value is NameOutcome {
  if (!isRecord(value)) return false
  switch (value['kind']) {
    case 'content': case 'engine': return true
    case 'address': {
      const { addresses } = value
      if (!Array.isArray(addresses) || addresses.length === 0 || addresses.length > MAX_ADDRESS_RECORDS) return false
      // By index: `every` skips the holes of a sparse list, and `ipv4Text(undefined)` is as undefined as `undefined`.
      for (let at = 0; at < addresses.length; at++) {
        const address: unknown = addresses[at]
        if (typeof address !== 'string' || (ipv4Text(address) !== address && ipv6Text(address) !== address)) return false
      }
      return value['provedBy'] === undefined || isNodeHandles(value['provedBy'])
    }
    case 'stop': return STOP_REASONS.has(value['reason'])
    default: return false
  }
}

/**
 * The rows of `group` a name walks through before the chain ends: those above the engine row, without the rows that are off, up to and including the first row
 * that is stopped or revoked (it ends the chain on a page of its own). `engine`: the engine row, when the walk reaches it on.
 */
function walked (group: readonly NameChainEntry[]): { readonly rows: readonly Extract<NameChainEntry, { readonly handle: string }>[], readonly engine: boolean } {
  const rows: Array<Extract<NameChainEntry, { readonly handle: string }>> = []
  for (const entry of group) {
    if (isEngineEntry(entry)) {
      // A closed row is off whatever state it names: a name under a namespace whose resolver is not added is never the engine's.
      if (entry.state === 'off' || entry.closed !== undefined) continue
      return { rows, engine: true }
    }
    if (entry.state === 'off') continue
    rows.push(entry)
    if (entry.state !== undefined && entry.state !== 'on') break
  }
  return { rows, engine: false }
}

/**
 * Whether the groups main sent the host allow `outcome` for `host`: a `content` or a stop is a page the verifier serves, and is always allowed; `engine` only when the
 * group of the host (the group of `*` for a domain with no group of its own) has the engine row on and reached, or the host is an address or a single label no group
 * decides, or no group stands for it at all, where the router sends every name; `address` only when a row above the engine is on over `NAMES_0_3` and is not the host's
 * own. A host under the suffix the protocols serve is never the engine's nor an address.
 */
export function outcomeFits (host: string, outcome: NameOutcome, entries: readonly NameChainEntry[]): boolean {
  if (outcome.kind === 'content' || outcome.kind === 'stop') return true
  const spelled = spellHost(host)
  if (spelled.kind === 'invalid') return false
  if (spelled.kind === 'engine') return outcome.kind === 'engine'
  if (spelled.namespace === `.${ADDRESS_SUFFIX}`) return false
  const own = entries.filter((entry) => entry.namespace === spelled.namespace)
  const group = own.length > 0 ? own : entries.filter((entry) => entry.namespace === '*')
  if (outcome.kind === 'engine') return group.length === 0 || walked(group).engine
  return walked(group).rows.some((row) => (row.state === undefined || row.state === 'on') && row.code === ADDRESS_NAMES_CODE && row.own !== true && row.unaskable !== true)
}

// Where a typed or linked address of a claimed scheme lands: `https://<scheme>.orivon/<written>`, redirected to the origin of the row's own spelling of the
// name, so one site has one origin however its address was written. The row is asked, so this is the one redirect that is not made at once.

import { isDnsLabel } from '../../resolution/dns-name.js'
import { ResolutionError } from '../../resolution/records.js'
import { MAX_ADDRESS_NAME } from '../../address.js'
import type { ProtocolAddresses } from '../../address.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { dnsRecordOf } from './scheme-dns-name.js'
import type { FetchRoute } from '../protocol.js'

/** What the endpoint asks of the row of a scheme: its one spelling of a name as written, in the route the request's connection arrived on. */
export type CanonicalOf = (scheme: string, written: string, signal?: AbortSignal, scope?: string, partition?: string, route?: FetchRoute) => Promise<string>

/** Every dot-separated label a DNS label, so the text can only be one host. */
const isHostName = (name: string): boolean => name.split('.').every(isDnsLabel)

/**
 * The origin to send a request for `written` (the first segment of the endpoint's path, still percent-encoded) to. A top-level-domain name is sent to its own
 * origin when the scheme follows names, with the row never asked; any other name to the origin of the spelling the row gives it. Throws a `ResolutionError`:
 * `invalid-name` for an address that is not valid, one the row refuses (its words on the error) or a spelling that cannot be a host.
 */
export async function originOfAddress (addresses: ProtocolAddresses, claim: SchemeClaim, written: string, canonical: CanonicalOf, signal?: AbortSignal, scope?: string, partition?: string, route?: FetchRoute): Promise<string> {
  const { scheme } = claim
  const shown = `${scheme}://${written.slice(0, MAX_ADDRESS_NAME)}`
  let decoded: string
  try {
    decoded = decodeURIComponent(written)
  } catch {
    throw new ResolutionError('invalid-name', `${shown} is not a valid address`)
  }
  // Any page can send one of these, and a row's parser may be slow on a long string.
  if (decoded.length > MAX_ADDRESS_NAME) throw new ResolutionError('invalid-name', `${scheme}:// names are at most ${String(MAX_ADDRESS_NAME)} characters`)
  // Only a spelling that is a host name once lowercased (nameOrigin lowercases it): encoded delimiters would otherwise end the host inside the Location.
  const named = claim.followsNames && isHostName(decoded.toLowerCase()) ? addresses.nameOrigin(decoded) : undefined
  if (named !== undefined) return named
  // A DNS name is no spelling a row gives: the browser reads what it publishes when the page is mounted, so its one spelling is the name itself.
  const name = dnsRecordOf(addresses, claim, decoded) !== undefined ? decoded.toLowerCase() : await canonical(scheme, decoded, signal, scope, partition, route)
  const origin = addresses.originFor(scheme, name)
  if (origin === undefined) throw new ResolutionError('invalid-name', `${scheme}://${name.slice(0, MAX_ADDRESS_NAME)} is too long, or not lowercase, to be a host of its own`)
  return origin
}

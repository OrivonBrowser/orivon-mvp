// The address schemes integrations claim, as the host holds them: the list main sent (`HostConfig.protocolSchemes`, then
// `protocol-schemes` while the host runs), checked again, and applied to every address table the host reads. Which row answers a
// scheme is read here too, by the host's serving path. Main may be mistaken about what is safe to serve, so nothing it sends is
// believed: a claim that is malformed, or names a scheme the browser, the internet or a descriptor keeps, is dropped and logged.

import { isReservedScheme } from '../../integrations/reserved.js'
import type { ProtocolAddresses } from '../address.js'
import { acceptedClaims } from '../scheme-claims.js'
import type { SchemeClaim } from '../scheme-claims.js'

export interface SchemeRows {
  /** The claims that passed the check, in the order main sent them. */
  readonly claims: () => readonly SchemeClaim[]
  /** The row and words that answer `scheme`, when it is claimed. */
  readonly claimOf: (scheme: string) => SchemeClaim | undefined
  /** Replaces the claims, in every table that follows. */
  readonly set: (list: readonly unknown[]) => void
  /** Applies the claims to `addresses` now and at each `set`. */
  readonly follow: (addresses: Pick<ProtocolAddresses, 'claimSchemes'>) => void
}

export function createSchemeRows (initial: readonly unknown[] | undefined, log: (message: string) => void = (message) => { console.warn(message) }): SchemeRows {
  let kept: readonly SchemeClaim[] = []
  const tables = new Set<Pick<ProtocolAddresses, 'claimSchemes'>>()
  const apply = (list: readonly unknown[]): void => {
    kept = acceptedClaims(list, (why) => { log(`[verifier] a claimed address scheme was dropped: ${why}`) }, isReservedScheme)
    for (const table of tables) table.claimSchemes(kept)
  }
  apply(initial ?? [])
  return {
    claims: () => kept,
    claimOf: (scheme) => kept.find((claim) => claim.scheme === scheme),
    set: apply,
    follow: (addresses) => {
      tables.add(addresses)
      addresses.claimSchemes(kept)
    }
  }
}

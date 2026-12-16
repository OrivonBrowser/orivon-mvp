// A page of a scheme an integration claims, as main tells it from a host: `<name>.<scheme>.orivon` of a scheme some row claims now.
import type { ProtocolAddresses } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { integrationLabel } from '../../protocols/scheme-claims.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { ServingIntegration } from './document-loads.js'

/** The claim of the integration that serves `host` and the name the host holds, spelled in lower case; undefined for any other host, a scheme's endpoint included, which serves no page. */
export function claimedPageOf (host: unknown, addresses: Pick<ProtocolAddresses, 'integrationHost'> = BUILTIN_ADDRESSES): { readonly claim: SchemeClaim, readonly name: string } | undefined {
  if (typeof host !== 'string' || host !== host.toLowerCase()) return undefined
  const found = addresses.integrationHost(host)
  return found?.name === undefined || found.claim === undefined ? undefined : { claim: found.claim, name: found.name }
}

/** Whether a held notice names the integration that serves the page it is for, and no node, which only a name a node answered is held for; undefined when its host is no claimed page. */
export function isHeldAtClaimedPage (message: Record<string, unknown>): boolean | undefined {
  const page = claimedPageOf(message['host'])
  return page === undefined ? undefined : message['row'] === page.claim.by.row && message['node'] === undefined
}

/** The integration the address table names for the claimed scheme `url` is a page of, now, by the name every screen gives it; none for any other address. */
export function servingIntegrationOf (url: string): ServingIntegration | undefined {
  const claim = URL.canParse(url) ? claimedPageOf(new URL(url).hostname)?.claim : undefined
  return claim === undefined ? undefined : { row: claim.by.row, name: integrationLabel(claim.by) }
}

// Who an integration is on a route. Its traffic signs in to a SOCKS5 proxy under a name of its own: not its offering site's
// (a site's tabs and its integrations are different parties), not the shared identity's, and not a sibling declaration's.

import { createHash } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { ParsedPrincipal } from '../../broker/policy/principal.js'

export type IntegrationPrincipal = Extract<ParsedPrincipal, { kind: 'integration' }>

/** The parts of `text` when it is exactly an integration principal, else undefined. */
export function integrationOf (text: string): IntegrationPrincipal | undefined {
  const parsed = parsePrincipal(text)
  return parsed?.kind === 'integration' ? parsed : undefined
}

/**
 * The key an integration's isolation credentials are made from: `integration:` and the SHA-256 of `<origin>#<declarationId>`,
 * in hex. The proxy sees a keyed hash of this, never the key, so the hash only keeps the origin out of a log of keys.
 */
export function integrationIdentityKey (principal: IntegrationPrincipal): string {
  return `integration:${createHash('sha256').update(`${principal.origin}#${principal.declarationId}`).digest('hex')}`
}

// Who a call is made by, as one string the grant store and the call checks key on.
// Only main builds a principal other than a site's, from what it has verified;
// every parser here refuses anything that merely looks like one, because a
// principal is authority.

import { isExtensionId } from './extension-id.js'
import { isPersistableOrigin, isolationKeyFromUrl } from './origin.js'

/** `https://site.example`, `integration:<origin>#<declarationId>`, `chrome-extension://<id>` or `internal:<name>`. */
export type Principal = string

export type ParsedPrincipal =
  | { readonly kind: 'site', readonly origin: string }
  | { readonly kind: 'integration', readonly origin: string, readonly declarationId: string }
  | { readonly kind: 'extension', readonly id: string }
  | { readonly kind: 'internal', readonly name: string }

const INTEGRATION_PREFIX = 'integration:'
const INTERNAL_PREFIX = 'internal:'
const EXTENSION_PREFIX = 'chrome-extension://'
const DECLARATION_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/
const INTERNAL_NAME = /^[a-z][a-z0-9-]{0,31}$/

/** The principal of an integration offered by `origin` under `declarationId`; null when either is not valid. */
export function integrationPrincipal (origin: string, declarationId: string): Principal | null {
  if (typeof origin !== 'string' || typeof declarationId !== 'string') return null
  if (!DECLARATION_ID.test(declarationId)) return null
  if (origin.includes('#') || isolationKeyFromUrl(origin) !== origin) return null
  return `${INTEGRATION_PREFIX}${origin}#${declarationId}`
}

/** The principal of an installed extension: its 32-letter id, which Chromium derives from the extension's key. Null for anything else. */
export function extensionPrincipal (id: string): Principal | null {
  return isExtensionId(id) ? `${EXTENSION_PREFIX}${id}` : null
}

/**
 * Takes a principal apart, or null for anything that is not exactly one.
 * A site principal is a canonical origin or local-file key; a string that
 * contains `#` or starts `internal:` or `integration:` is never read as an
 * origin. `chrome-extension://<id>` is an extension's principal when the id
 * is exactly 32 letters a to p, and nothing otherwise.
 */
export function parsePrincipal (text: string): ParsedPrincipal | null {
  if (typeof text !== 'string') return null
  if (text.startsWith(INTERNAL_PREFIX)) {
    const name = text.slice(INTERNAL_PREFIX.length)
    return INTERNAL_NAME.test(name) ? { kind: 'internal', name } : null
  }
  if (text.startsWith(INTEGRATION_PREFIX)) return parseIntegration(text.slice(INTEGRATION_PREFIX.length))
  if (text.startsWith(EXTENSION_PREFIX)) {
    const id = text.slice(EXTENSION_PREFIX.length)
    return isExtensionId(id) ? { kind: 'extension', id } : null
  }
  if (text.includes('#') || isolationKeyFromUrl(text) !== text) return null
  return { kind: 'site', origin: text }
}

/** The caller of a payment's holdings and executors; the wallet answers it as it answers a site, on the paying site's behalf. */
export const PAYMENTS_PRINCIPAL: Principal = 'internal:payments'

/** The caller of the EthFS node's work: it reads Ethereum and has the wallet sign and send a series of transactions, on behalf of the site that asked it to store files. */
export const ETHFS_PRINCIPAL: Principal = 'internal:ethfs'

/** The caller of a name change the browser makes for a site: the wallet answers it with the main address, on the site's behalf, and only for the one transaction the change builds. */
export const NAMES_PRINCIPAL: Principal = 'internal:names'

/**
 * The internal callers, the one list: main-process code that skips code grants and may call browser-only
 * codes and groups. They are reachable only through main's own internal call (never `broker.use`, never a
 * control message), and a frame's key is refused if it starts with `internal:` (`callerKeyFromSenderFrame`).
 * A later caller is appended here with a test that a frame cannot become it.
 */
export const INTERNAL_PRINCIPALS: readonly Principal[] = ['internal:browser', 'internal:verifier', 'internal:passwords', 'internal:wallet', PAYMENTS_PRINCIPAL, ETHFS_PRINCIPAL, NAMES_PRINCIPAL]

/** The internal callers the wallet answers as it answers a site: with the main address, on the site they serve, for a call main made through `callInternal`. The names caller is answered the same way for its one name-change transaction only, which the wallet checks on its own. */
export const WALLET_SERVED_INTERNALS: readonly Principal[] = [PAYMENTS_PRINCIPAL, ETHFS_PRINCIPAL]

export function isInternalPrincipal (text: string): boolean {
  return INTERNAL_PRINCIPALS.includes(text)
}

export function principalKind (text: string): ParsedPrincipal['kind'] | null {
  return parsePrincipal(text)?.kind ?? null
}

/**
 * The one key a grant, a handle table, a stored record and the data kept for a principal are filed under: a site's isolation key
 * (`isolationKeyFromUrl`, so `https://app.example:443` and `https://app.example` are one key) or an integration principal exactly
 * as it is. Null for everything else: an extension's principal, an internal caller and a string that only looks like a principal
 * are never a key, so no capability, ledger or table serves one. An integration principal is built only by main, from what it
 * has verified; a frame's key is refused when it spells one (`callerKeyFromSenderFrame`, T3).
 *
 * Two principals of one origin, and a principal and its offering site, are three different strings, so none shares a grant, a
 * socket count, a folder (`appDataRoot`) or a secrets key (`deriveSecretKeyBytes`).
 */
export function principalKey (text: string): string | null {
  if (typeof text !== 'string') return null
  const site = isolationKeyFromUrl(text)
  if (site !== null) return site
  return parsePrincipal(text)?.kind === 'integration' ? text : null
}

/**
 * Whether a record filed under `key` may be written to disk. A site's follows T13c (`isPersistableOrigin`); an integration's
 * follows the origin that offers it, so one offered from a loopback or plain-http origin is kept for the session only.
 */
export function isPersistableKey (key: string): boolean {
  const parsed = parsePrincipal(key)
  return isPersistableOrigin(parsed?.kind === 'integration' ? parsed.origin : key)
}

/**
 * The origin of a site principal; null for every other kind. An integration is
 * never its offering site: grants given to the site do not reach it.
 */
export function siteOriginOf (text: string): string | null {
  const parsed = parsePrincipal(text)
  return parsed?.kind === 'site' ? parsed.origin : null
}

function parseIntegration (rest: string): ParsedPrincipal | null {
  const hash = rest.indexOf('#')
  if (hash === -1) return null
  const origin = rest.slice(0, hash)
  const declarationId = rest.slice(hash + 1)
  if (!DECLARATION_ID.test(declarationId) || isolationKeyFromUrl(origin) !== origin) return null
  return { kind: 'integration', origin, declarationId }
}

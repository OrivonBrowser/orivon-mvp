// `capabilities.web` (ADR-0019, ADR-0039), split out of ./capabilities.ts
// (docs/development/code-guidelines.md Rule 2) as ./embed.ts, its larger half,
// is. Same stance as manifest.ts: THE INPUT IS ADVERSARIAL, every check
// REJECTS rather than repairs, and every rejection reason is developer-facing.

import type { EmbedCapability, WebCapability } from '../../contracts/index.js'
import { ownProperty } from '../../broker/policy/own-property.js'
import { webContextOriginRejection } from '../../broker/policy/web-context-origin.js'
import { readEmbed } from './embed.js'
import { describeValue, extraKey, isAny, isRecord, optionalStringArray, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against the contract's `WebCapability`. */
const WEB_CAPABILITY_KEYS = ['contexts', 'embed']
const MAX_PATTERNS = 256

/**
 * ADR-0019's `web.contexts` grammar: each entry is an EXACT
 * `https://host[:port]` origin -- no wildcard, no path, no userinfo, no
 * query or fragment, no address literal outside public unicast (T12) and no
 * localhost name -- and `url.origin === input` is what makes the canonical
 * form the ONLY accepted spelling (capability-api.ts's own doc on
 * `WebCapability.contexts`), the same "write it exactly as it will be
 * compared" rule `validateConnectHost`'s `not-canonical` case already
 * enforces for a connect pattern's host, applied here to a whole origin
 * string. A grant's `patterns` for `web.context` compare these strings
 * exactly (manifest.ts's own doc), so a second spelling of the same origin
 * would silently fail to match the one the person actually consented to.
 *
 * The GRAMMAR itself is `webContextOriginRejection`
 * (`../../broker/policy/web-context-origin.js`), shared with `../broker/
 * capabilities/web.ts`'s own runtime gate -- one implementation of the rule
 * (code-guidelines.md Rule 3, the same split `declarableConnectHostRejection`
 * already uses for tcp.connect/https.connect); this function owns only the
 * developer-facing MESSAGE per reason.
 */
function validateWebContextOrigin (origin: string, field: string): void {
  const rejection = webContextOriginRejection(origin)
  if (rejection === null) return
  switch (rejection) {
    case 'unparseable':
      reject(`${field} is not a valid URL: ${describeValue(origin)}`)
      break
    case 'not-https':
      reject(`${field} must be an https origin: ${describeValue(origin)}`)
      break
    case 'wildcard-host':
      reject(`${field} must be an EXACT origin -- no wildcard host is accepted: ${describeValue(origin)}`)
      break
    case 'userinfo':
      reject(`${field} must carry no userinfo: ${describeValue(origin)}`)
      break
    case 'query-or-fragment':
      reject(`${field} must carry no query or fragment: ${describeValue(origin)}`)
      break
    case 'path':
      reject(`${field} must carry no path beyond the bare origin: ${describeValue(origin)}`)
      break
    case 'not-canonical':
      reject(
        `${field} is not written in its own canonical origin form -- write it exactly as its ` +
        `own \`new URL(...).origin\` (capability-api.ts's WebCapability.contexts): ${describeValue(origin)}`
      )
      break
    case 'address-not-public-unicast':
      reject(`${field} host is an address literal outside public unicast (security-model.md T12): ${describeValue(origin)}`)
      break
    case 'localhost-name':
      reject(`${field} host may not be a localhost name (RFC 6761 SS6.3, the whole .localhost namespace): ${describeValue(origin)}`)
      break
  }
}

export function readWeb (raw: unknown, path: string): WebCapability {
  if (!isRecord(raw)) reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, WEB_CAPABILITY_KEYS)
  if (extra !== null) reject(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const contexts = optionalStringArray(raw, path, 'contexts', MAX_PATTERNS, (origin, i) => {
    validateWebContextOrigin(origin, `${path}.contexts[${i}]`)
  })
  const embedRaw = ownProperty(raw, 'embed', isAny)
  const embed = embedRaw === undefined ? undefined : readEmbed(embedRaw, `${path}.embed`)

  const result: { contexts?: readonly string[], embed?: EmbedCapability } = {}
  if (contexts !== undefined) result.contexts = contexts
  if (embed !== undefined) result.embed = embed
  return result
}

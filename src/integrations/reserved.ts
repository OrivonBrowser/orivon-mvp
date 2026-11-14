// What the browser keeps for itself when an integration claims a namespace or an address scheme, or defines a code: the names
// the internet and the network already use, the schemes that already mean something, and the codes only Orivon's registry defines.

import { parse } from 'tldts'
import { mayDefine } from '../broker/policy/standard-code.js'
import { BUILTIN_PROTOCOLS } from '../protocols/builtin.js'
import { ISO_3166_CODES } from '../protocols/iso-3166-codes.js'
import { RESERVED_TOP_LEVEL_DOMAINS, isFixedReservedScheme } from '../protocols/reserved-names.js'
import { OTHER_NAMES_KEY } from './registry-model.js'

/** A special-use name of two labels, which the namespace grammar cannot spell yet but a later grammar may. */
const TWO_LABEL_NAMES: readonly string[] = ['home.arpa']

/** The special-use names and the address suffix, as namespaces (`.localhost`). The two-letter labels ISO 3166-1 holds are checked by `isReservedNamespace` from a list of their own. */
export const RESERVED_NAMESPACES: readonly string[] = [...RESERVED_TOP_LEVEL_DOMAINS, ...TWO_LABEL_NAMES].map((name) => `.${name}`).sort()

const RESERVED_SET: ReadonlySet<string> = new Set(RESERVED_NAMESPACES)

/**
 * True when `namespace` (a dot and its label, `.sol`) is a name no resolver may claim: a special-use name, the address suffix, or a two-letter
 * label that ISO 3166-1 holds. A two-letter label the standard holds is a country's or ISO's own, delegated by ICANN or not (`.bl`, `.eh` and
 * `.bq` are not, and `tldts` does not list them); one it does not hold, such as `.ox`, names no country and is open to a resolver. A
 * top-level domain ICANN delegates is not reserved: it may be claimed, and `isEngineFirstNamespace` says where its row stands.
 */
export function isReservedNamespace (namespace: string): boolean {
  if (typeof namespace !== 'string' || !namespace.startsWith('.')) return false
  return RESERVED_SET.has(namespace) || ISO_3166_CODES.has(namespace.slice(1).toLowerCase())
}

/**
 * True for the namespaces the internet's DNS answers: `*`, every other name, and a top-level domain ICANN delegates (asked of `tldts` as the suffix of a
 * host under it). A resolver row of such a namespace is installed below the engine row of its group, and a move above it is confirmed by the person.
 */
export function isEngineFirstNamespace (namespace: string): boolean {
  if (namespace === OTHER_NAMES_KEY) return true
  if (typeof namespace !== 'string' || !namespace.startsWith('.')) return false
  return parse(`x${namespace}`).isIcann === true
}

/** True for a code only Orivon's registry may define: well-formed, with no definer. A site's own code names the site as its definer. */
export function isReservedCode (code: string): boolean {
  return mayDefine(code, { official: true }) && !mayDefine(code, { official: false })
}

/** True when `scheme` means something the browser or the wider internet already relies on, or is one a built-in protocol descriptor serves. Any other scheme, `web3` among them, is not reserved. */
export function isReservedScheme (scheme: string): boolean {
  if (typeof scheme !== 'string') return false
  if (isFixedReservedScheme(scheme)) return true
  return BUILTIN_PROTOCOLS.some((protocol) => protocol.schemes.includes(scheme.toLowerCase()))
}

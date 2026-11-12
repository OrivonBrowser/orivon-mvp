// What the browser keeps for itself when an integration claims a namespace or an address scheme, or defines a code: the names
// the internet and the network already use, the schemes that already mean something, and the codes only Orivon's registry defines.

import { parse } from 'tldts'
import { mayDefine } from '../broker/policy/standard-code.js'
import { BUILTIN_PROTOCOLS } from '../protocols/builtin.js'
import { IANA_PERMANENT_SCHEMES, NEVER_EXTERNAL_SCHEMES, OWN_GRAMMAR_SCHEMES, RESERVED_SCHEMES, RESERVED_SCHEME_PREFIXES, RESERVED_TOP_LEVEL_DOMAINS } from '../protocols/reserved-names.js'

/** A special-use name of two labels, which the namespace grammar cannot spell yet but a later grammar may. */
const TWO_LABEL_NAMES: readonly string[] = ['home.arpa']

/** The special-use names and the address suffix, as namespaces (`.localhost`). The ICANN names are checked by `isReservedNamespace`: they are a list the `tldts` package carries. */
export const RESERVED_NAMESPACES: readonly string[] = [...RESERVED_TOP_LEVEL_DOMAINS, ...TWO_LABEL_NAMES].map((name) => `.${name}`).sort()

const RESERVED_SET: ReadonlySet<string> = new Set(RESERVED_NAMESPACES)

/** A dot and two letters: the shape of an ISO 3166 country code. */
const TWO_LETTERS = /^\.[a-z]{2}$/i

/** True when `namespace` (a dot and its label, `.sol`) is a special-use name, the address suffix, a two-letter label, or a top-level domain ICANN delegates. */
export function isReservedNamespace (namespace: string): boolean {
  if (typeof namespace !== 'string' || !namespace.startsWith('.')) return false
  if (RESERVED_SET.has(namespace)) return true
  // ICANN keeps every two-letter code for country domains (ISO 3166), delegated or not: `.bl`, `.eh` and `.bq` are not yet and
  // `tldts` does not list them, but each is a name a country may be given, so no resolver may take one.
  if (TWO_LETTERS.test(namespace)) return true
  // A label ICANN has delegated, asked of `tldts` as the suffix of a host under it.
  return parse(`x${namespace}`).isIcann === true
}

/** True for a code only Orivon's registry may define: well-formed, with no definer. A site's own code names the site as its definer. */
export function isReservedCode (code: string): boolean {
  return mayDefine(code, { official: true }) && !mayDefine(code, { official: false })
}

const RESERVED_SCHEME_SET: ReadonlySet<string> = new Set([
  ...RESERVED_SCHEMES, 'chrome', 'devtools', 'view-source', ...NEVER_EXTERNAL_SCHEMES, ...OWN_GRAMMAR_SCHEMES, ...IANA_PERMANENT_SCHEMES
])

/** True when `scheme` means something the browser or the wider internet already relies on, or is one a built-in protocol descriptor serves. Any other scheme, `web3` among them, is not reserved. */
export function isReservedScheme (scheme: string): boolean {
  if (typeof scheme !== 'string') return false
  const name = scheme.toLowerCase()
  if (RESERVED_SCHEME_SET.has(name) || RESERVED_SCHEME_PREFIXES.some((prefix) => name.startsWith(prefix))) return true
  return BUILTIN_PROTOCOLS.some((protocol) => protocol.schemes.includes(name))
}

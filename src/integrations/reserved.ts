// What the browser keeps for itself when an integration claims a namespace or defines a code: the names the internet
// and the network already use, and the codes only Orivon's registry defines.

import { parse } from 'tldts'
import { mayDefine } from '../broker/policy/standard-code.js'
import { ISO_3166_CODES } from '../protocols/iso-3166-codes.js'
import { RESERVED_TOP_LEVEL_DOMAINS } from '../protocols/reserved-names.js'

/** A special-use name of two labels, which the namespace grammar cannot spell yet but a later grammar may. */
const TWO_LABEL_NAMES: readonly string[] = ['home.arpa']

/** The special-use names and the address suffix, as namespaces (`.localhost`). The ICANN names are checked by `isReservedNamespace`: they are a list the `tldts` package carries. */
export const RESERVED_NAMESPACES: readonly string[] = [...RESERVED_TOP_LEVEL_DOMAINS, ...TWO_LABEL_NAMES].map((name) => `.${name}`).sort()

const RESERVED_SET: ReadonlySet<string> = new Set(RESERVED_NAMESPACES)

/** True when `namespace` (a dot and its label, `.sol`) is a special-use name, the address suffix, a two-letter label that ISO 3166-1 holds, or a top-level domain ICANN delegates. */
export function isReservedNamespace (namespace: string): boolean {
  if (typeof namespace !== 'string' || !namespace.startsWith('.')) return false
  if (RESERVED_SET.has(namespace)) return true
  // A two-letter label the standard holds is a country's or ISO's own, delegated by ICANN or not yet (`.bl`, `.eh` and `.bq`
  // are not, and `tldts` does not list them). A two-letter label it does not hold, such as `.og`, names no country and stays
  // open to a resolver unless the check below finds ICANN has delegated it.
  if (ISO_3166_CODES.has(namespace.slice(1).toLowerCase())) return true
  // A label ICANN has delegated, asked of `tldts` as the suffix of a host under it.
  return parse(`x${namespace}`).isIcann === true
}

/** True for a code only Orivon's registry may define: well-formed, with no definer. A site's own code names the site as its definer. */
export function isReservedCode (code: string): boolean {
  return mayDefine(code, { official: true }) && !mayDefine(code, { official: false })
}

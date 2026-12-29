// The one spelling of a name: what the host turns into the origin of a site, so that two spellings never make two sites.

import { parseWritten, type Host } from './host.js'
import { openableHost } from './names.js'

/**
 * The host this build opens, from what a person or a link wrote after the scheme: an address in lower case, or a `.eth` name in
 * lower case, with `:1` (or `:eth`) dropped. Another chain is an `unsupported-chain` error, anything else that is not an address or a
 * `.eth` name an `invalid-url` error.
 */
export function canonicalHost (written: string): Host {
  return openableHost(parseWritten(written))
}

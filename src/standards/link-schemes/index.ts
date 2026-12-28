// The link-scheme files Orivon defines, one JSON file each, named after the scheme and listed in the order the Link schemes page shows them. Each
// file is validated when this module loads.

import bitcoin from './bitcoin.json'
import { validateLinkScheme, type LinkSchemeFile } from './link-scheme.js'
import magnet from './magnet.json'
import mailto from './mailto.json'
import nostr from './nostr.json'

function defined (input: unknown): LinkSchemeFile {
  const result = validateLinkScheme(input)
  if (!result.ok) throw new Error(`link-scheme file is not valid: ${result.errors.join('; ')}`)
  return result.file
}

/** The schemes with a file, in page order. */
export const LINK_SCHEMES: readonly LinkSchemeFile[] = [magnet, bitcoin, nostr, mailto].map(defined)

/** The file of `scheme` (in lower case), or undefined for a scheme with none. */
export function linkSchemeFile (scheme: string): LinkSchemeFile | undefined {
  return LINK_SCHEMES.find((file) => file.scheme === scheme)
}

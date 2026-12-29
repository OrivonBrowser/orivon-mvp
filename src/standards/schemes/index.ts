// The scheme files Orivon defines, one JSON file each, named after the scheme. A row for a scheme with a file here is held to its vectors
// when it is installed. The file is validated when this module loads.

import { validateScheme, type SchemeFile } from './scheme.js'
import web3 from './web3.json'

function defined (input: unknown): SchemeFile {
  const result = validateScheme(input)
  if (!result.ok) throw new Error(`scheme file is not valid: ${result.errors.join('; ')}`)
  return result.file
}

/** The schemes with a file. */
export const SCHEMES: readonly SchemeFile[] = [web3].map(defined)

/** The file of `scheme` (in lower case), or undefined for a scheme with none. */
export function schemeFile (scheme: string): SchemeFile | undefined {
  return SCHEMES.find((file) => file.scheme === scheme)
}

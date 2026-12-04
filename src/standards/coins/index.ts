// The coin files Orivon holds, one JSON file each, named after the crypto code and read by the wallet for every Crypto of the code, however it is
// installed. Each file is validated when this module loads, and no payload type belongs to two coins.

import btc from './btc-0-1.json'
import { validateCoin } from './coin.js'
import type { CoinFile, CoinRequires } from './coin.js'
import eth from './eth-0-1.json'
import nostr from './nostr-0-1.json'

function defined (input: unknown): CoinFile {
  const result = validateCoin(input)
  if (!result.ok) throw new Error(`coin file is not valid: ${result.errors.join('; ')}`)
  return result.file
}

/** The coins with a file, in the order the wallet lists their rows. */
export const COIN_FILES: readonly CoinFile[] = [eth, btc, nostr].map(defined)

const owners = new Map<string, string>()
for (const file of COIN_FILES) {
  for (const type of file.payloadTypes) {
    const other = owners.get(type)
    if (other !== undefined) throw new Error(`coin files ${other} and ${file.code} both name the payload type ${type}`)
    owners.set(type, file.code)
  }
}

/** The file of `code`, or undefined for a code with none. */
export function coinFile (code: string): CoinFile | undefined {
  return COIN_FILES.find((file) => file.code === code)
}

/** The codes that have a coin file: the coins a Crypto may answer and an Address list may list. */
export const COIN_CODES: readonly string[] = COIN_FILES.map((file) => file.code)

/** The payload types a request for `code` may name; none for a code with no file. */
export function payloadTypesOf (code: string): readonly string[] {
  return coinFile(code)?.payloadTypes ?? []
}

/** Every payload type some coin file names. */
export function coinPayloadTypes (): readonly string[] {
  return COIN_FILES.flatMap((file) => file.payloadTypes)
}

/** The keys a Crypto of `code` asks for, or undefined for a code with no file. */
export function requiresOf (code: string): CoinRequires | undefined {
  return coinFile(code)?.requires
}

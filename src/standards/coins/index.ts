// The coin files Orivon holds, one entry of `coins.json` for each crypto code, read by the wallet for every Crypto of the code, however it is
// installed. Each entry is validated when this module loads, and no payload type and no name of a page's window belongs to two coins.

import coins from './coins.json'
import { validateCoin } from './coin.js'
import type { CoinFile, CoinRequires } from './coin.js'

function defined (input: unknown): CoinFile {
  const result = validateCoin(input)
  if (!result.ok) throw new Error(`coin file is not valid: ${result.errors.join('; ')}`)
  return result.file
}

/** The coins with a file, in the order the wallet lists their rows. */
export const COIN_FILES: readonly CoinFile[] = coins.map(defined)

const owners = new Map<string, string>()
for (const file of COIN_FILES) {
  for (const type of file.payloadTypes) {
    const other = owners.get(type)
    if (other !== undefined) throw new Error(`coin files ${other} and ${file.code} both name the payload type ${type}`)
    owners.set(type, file.code)
  }
}

const named = COIN_FILES.flatMap((file) => [...file.names, ...file.lists])
if (new Set(named).size !== named.length) throw new Error('two coin files name the same name of a page\'s window')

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

/** The spellings of its key a coin's Address lists may name, none for a code with no file or one spelling. */
export function formatsOf (code: string): readonly string[] {
  return coinFile(code)?.formats ?? []
}

/** The invoices a payment of `asset` may be asked with: the coin they are asked in, the form they are written in, and whether the asset is paid by invoice alone. Undefined for an asset that takes none. */
export function invoicesFor (asset: { readonly code: string, readonly asset: string }): { readonly coin: string, readonly form: string, readonly only: boolean } | undefined {
  const file = COIN_FILES.find(({ code, invoices }) => invoices?.asset === asset.asset && (invoices.code === asset.code || code === asset.code))
  return file?.invoices === undefined ? undefined : { coin: file.code, form: file.invoices.form, only: file.invoices.code === asset.code }
}

/** The one-word names of a page's window a Crypto of `codes` may be found under. */
export const windowNamesOf = (codes: readonly string[]): readonly string[] => codes.flatMap((code) => coinFile(code)?.names ?? [])

/** The lists of a page's window a Crypto of `codes` may add an entry to. */
export const windowListsOf = (codes: readonly string[]): readonly string[] => codes.flatMap((code) => coinFile(code)?.lists ?? [])

/** The network module whose nodes can prove the reads of `code`, or undefined when none does. */
export function provenByOf (code: string): string | undefined {
  return coinFile(code)?.provenBy
}

/** Whether a transaction of `code` that `blocks` blocks hold is settled; never for a coin whose file does not say how many it takes. */
export function settledAt (code: string, blocks: number): boolean {
  const need = coinFile(code)?.confirmations
  return need !== undefined && blocks >= need
}

/** The keys a Crypto of `code` asks for, or undefined for a code with no file. */
export function requiresOf (code: string): CoinRequires | undefined {
  return coinFile(code)?.requires
}

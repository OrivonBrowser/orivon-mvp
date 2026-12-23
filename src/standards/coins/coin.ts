// The format of a coin file (orivon-coin/1): what Orivon holds of one crypto code besides the code's own standard module, the payload types
// a Crypto of the code may ask an Account to sign and the keys it will ask for. One entry of `coins.json` per code; the wallet reads them for every Crypto of
// the code, so a Crypto can neither word a request another code covers nor ask for a key outside its coin's subtree, and takes no name of a page's window but the coin's own. A digest type is in no
// file: an Account signs the 32 bytes of one without reading them, so a Crypto that could ask for one could have the person sign anything.

import { parseStandardCode } from '../../broker/policy/standard-code.js'

export const COIN_FORMAT = 'orivon-coin/1'

/** The keys a Crypto of the coin asks an Account for; `CryptoRequires` of the wallet has the same fields. */
export interface CoinRequires {
  readonly scheme: string
  readonly capabilities: readonly string[]
  /** The coin's own subtrees, as path templates (`m/44'/60'/{*}`). */
  readonly keyList: readonly string[]
  /** Subtrees the coin holds back though it asks for no key in them. */
  readonly reserved?: readonly string[]
}

export interface CoinFile {
  readonly format: typeof COIN_FORMAT
  readonly code: string
  readonly payloadTypes: readonly string[]
  /** The spellings of the coin's key an Address list may name (`format` of `ADDRESS_LIST_0_1`) and a Crypto reads, when the coin has more than one; none for a coin with one. */
  readonly formats: readonly string[]
  /** The invoices asked in the coin, when it has any. */
  readonly invoices?: CoinInvoices
  /** The one-word names of a page's window the coin is found under (`page` of a Crypto of the code), as the pages of the web know them. */
  readonly names: readonly string[]
  /** The lists of a page's window an entry for the coin may be added to (`announce` of a door). */
  readonly lists: readonly string[]
  readonly requires: CoinRequires
  /** The network module whose nodes can prove what is read of the coin; none for a coin whose reads a node is only taken at its word for. */
  readonly provenBy?: string
  /** How many blocks must hold a transaction of the coin before a payment of it is settled, for a coin whose payments the browser follows by their blocks. */
  readonly confirmations?: number
}

/** One form of invoice: how its text is written (`bolt11`), and the asset a payment of one is of, by the code and the name an order writes. */
export interface CoinInvoices {
  readonly form: string
  readonly code: string
  readonly asset: string
}

const WORD = /^[a-z][a-z0-9-]{0,63}$/
const FORMAT = /^[a-z][a-z0-9]{0,31}(?:-[a-z0-9]{1,16}){0,2}$/
const TEMPLATE = /^m(?:\/[0-9]+'?)*\/\{\*\}$/
const DIGEST = /^digest-/
const ASSET = /^[A-Za-z0-9]{1,12}$/
const WINDOW_NAME = /^[a-z][A-Za-z0-9_]{0,63}$/

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value)
const isText = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value)

function listOf (value: unknown, pattern: RegExp, name: string, errors: string[], min = 1): readonly string[] {
  if (!isList(value) || value.length < min || value.length > 16 || !value.every((each) => isText(each, pattern)) || new Set(value).size !== value.length) {
    errors.push(`${name} is not a list of ${min === 0 ? 'zero or more' : 'one or more'} distinct entries of the right form`)
    return []
  }
  return value as readonly string[]
}

/** The `invoices` of a file, or undefined with why it is not one. */
function invoicesOf (value: unknown, errors: string[]): CoinInvoices | undefined {
  const { form, code, asset, ...rest } = typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
  if (Object.keys(rest).length === 0 && isText(form, WORD) && typeof code === 'string' && parseStandardCode(code) !== null && isText(asset, ASSET)) return { form, code, asset }
  errors.push('invoices is not a form, a code and an asset')
  return undefined
}

/** The file as a `CoinFile`, or every rule it breaks. */
export function validateCoin (input: unknown): { readonly ok: true, readonly file: CoinFile } | { readonly ok: false, readonly errors: readonly string[] } {
  const errors: string[] = []
  const file = typeof input === 'object' && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : undefined
  if (file === undefined) return { ok: false, errors: ['the file is not an object'] }
  for (const key of Object.keys(file)) if (!['format', 'code', 'payloadTypes', 'formats', 'invoices', 'names', 'lists', 'requires', 'provenBy', 'confirmations'].includes(key)) errors.push(`${key} is not a field of a coin file`)
  if (file['format'] !== COIN_FORMAT) errors.push(`format is not ${COIN_FORMAT}`)
  const code = file['code']
  const parsed = typeof code === 'string' ? parseStandardCode(code) : null
  if (typeof code !== 'string' || parsed === null || parsed.definer !== undefined) errors.push('code is not a code of Orivon\'s own')
  const provenBy = file['provenBy']
  const node = typeof provenBy === 'string' ? parseStandardCode(provenBy) : null
  if (provenBy !== undefined && (node === null || node.definer !== undefined)) errors.push('provenBy is not a code of Orivon\'s own')
  const confirmations = file['confirmations']
  if (confirmations !== undefined && !(Number.isSafeInteger(confirmations) && (confirmations as number) >= 1 && (confirmations as number) <= 100)) errors.push('confirmations is not a whole number of blocks from 1 to 100')
  const payloadTypes = listOf(file['payloadTypes'], WORD, 'payloadTypes', errors)
  if (payloadTypes.some((type) => DIGEST.test(type))) errors.push('payloadTypes names a digest type, which no coin may')
  const formats = file['formats'] === undefined ? [] : listOf(file['formats'], FORMAT, 'formats', errors, 0)
  const invoices = file['invoices'] === undefined ? undefined : invoicesOf(file['invoices'], errors)
  const names = file['names'] === undefined ? [] : listOf(file['names'], WINDOW_NAME, 'names', errors, 0)
  const lists = file['lists'] === undefined ? [] : listOf(file['lists'], WINDOW_NAME, 'lists', errors, 0)
  const requires = typeof file['requires'] === 'object' && file['requires'] !== null && !Array.isArray(file['requires']) ? file['requires'] as Record<string, unknown> : undefined
  if (requires === undefined) {
    errors.push('requires is not an object')
    return { ok: false, errors }
  }
  for (const key of Object.keys(requires)) if (!['scheme', 'capabilities', 'keyList', 'reserved'].includes(key)) errors.push(`requires.${key} is not a field`)
  if (!isText(requires['scheme'], WORD)) errors.push('requires.scheme is not a word')
  const capabilities = listOf(requires['capabilities'], WORD, 'requires.capabilities', errors)
  const keyList = listOf(requires['keyList'], TEMPLATE, 'requires.keyList', errors)
  const reserved = requires['reserved'] === undefined ? undefined : listOf(requires['reserved'], TEMPLATE, 'requires.reserved', errors, 0)
  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    file: { format: COIN_FORMAT, code: code as string, ...(provenBy === undefined ? {} : { provenBy: provenBy as string }), ...(confirmations === undefined ? {} : { confirmations: confirmations as number }), payloadTypes, formats, ...(invoices === undefined ? {} : { invoices }), names, lists, requires: { scheme: requires['scheme'] as string, capabilities, keyList, ...(reserved === undefined || reserved.length === 0 ? {} : { reserved }) } }
  }
}

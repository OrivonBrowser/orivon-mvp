// What an answer of `NAMES_PAY_0_1.payTo` may be, as data (`pay-accounts.json`): the coin types a name can be paid on (ENSIP-9, ENSIP-11) and the shape of an account
// of each. The standard lets `payTo` ask any of them, so the check is its own definition of an answer and depends on no installed integration. An account is its canonical
// text, null when it is no account at all (the zero account), or undefined when the text is no account of the coin type.
import { Address } from '@scure/btc-signer'
import { getAddress, isAddress, zeroAddress } from 'viem'
import rows from './pay-accounts.json'

type Shape =
  | { readonly shape: 'checksummed-hex-20' }
  | { readonly shape: 'output-script-address', readonly network: Parameters<typeof Address>[0] }
type Row = Shape & { readonly coinTypes: ReadonlyArray<readonly number[]> }

const ROWS = rows as unknown as readonly Row[]

function rowOf (coinType: unknown): Row | undefined {
  if (typeof coinType !== 'number' || !Number.isInteger(coinType)) return undefined
  return ROWS.find((row) => row.coinTypes.some(([first, last]) => coinType >= (first as number) && coinType <= (last as number)))
}

/** Whether a name may be paid on this coin type: no other number is one the browser can check an account of. */
export function isPayableCoinType (coinType: unknown): coinType is number {
  return rowOf(coinType) !== undefined
}

function hexAccount (account: string): string | null | undefined {
  if (!isAddress(account, { strict: false })) return undefined
  const digits = account.slice(2)
  // Mixed case claims a checksum, so it has to be the right one; one case claims none and is only rewritten.
  if (digits !== digits.toLowerCase() && digits !== digits.toUpperCase() && getAddress(account) !== account) return undefined
  const checksummed = getAddress(account)
  return checksummed === zeroAddress ? null : checksummed
}

function scriptAddress (network: Parameters<typeof Address>[0], text: string): string | undefined {
  const codec = Address(network)
  try {
    return codec.encode(codec.decode(text))
  } catch {
    return undefined
  }
}

/** The account `text` writes on this coin type, in its canonical form. A mixed-case value with a wrong checksum, an address of another network and text of no account's form are undefined. */
export function recipientText (coinType: number, text: string): string | null | undefined {
  const row = rowOf(coinType)
  if (row === undefined) return undefined
  return row.shape === 'checksummed-hex-20' ? hexAccount(text) : scriptAddress(row.network, text)
}

// What the text typed as the recipient of a Bitcoin payment is: an account, written the one way, or why it is not. Nothing is repaired. A name is shaped and looked up by the browser, with the coin
// type the asset lists; what is not an account of this coin is refused here.
import { Address, NETWORK } from '@scure/btc-signer'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'

export type RecipientReply =
  | { readonly ok: true, readonly address: string }
  | { readonly ok: false, readonly words: string }

const EVM_SHAPE = /^0x[0-9a-fA-F]{40}$/
const BLANK_OR_CONTROL = /[\p{Cc}\s]/u
const MAINNET = Address(NETWORK)

const OTHER_COIN = 'This is an Ethereum address, and you are sending BTC. Choose an Ethereum asset, or type a Bitcoin address.'
const TESTNET = 'This is a Bitcoin test network address. Orivon pays Bitcoin on the main network only.'
const UNREADABLE = 'This is not an address or a name Orivon can read.'

/** Only the space character is taken off the ends: a line break or a no-break space around the text is text that cannot be read, not text to repair. */
function trimSpaces (text: string): string {
  let start = 0
  let end = text.length
  while (start < end && text.charCodeAt(start) === 0x20) start += 1
  while (end > start && text.charCodeAt(end - 1) === 0x20) end -= 1
  return text.slice(start, end)
}

/** A mainnet address in lower case where its encoding has one, or undefined; a mixed-case value with a wrong checksum and a testnet address are undefined. */
function mainnetAddress (text: string): string | undefined {
  try {
    return MAINNET.encode(MAINNET.decode(text))
  } catch {
    return undefined
  }
}

export function btcRecipient (text: string): RecipientReply {
  const typed = trimSpaces(text)
  const refused = (words: string): RecipientReply => ({ ok: false, words })
  if (typed === '' || BLANK_OR_CONTROL.test(typed)) return refused(UNREADABLE)
  const account = mainnetAddress(typed)
  if (account !== undefined) return { ok: true, address: account }
  const other = decodeAddress(typed)
  if (other !== null) return refused(other.network !== 'mainnet' ? TESTNET : UNREADABLE)
  return refused(EVM_SHAPE.test(typed) ? OTHER_COIN : UNREADABLE)
}

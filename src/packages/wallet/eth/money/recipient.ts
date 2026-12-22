// What the text typed as the recipient of an asset is to Ethereum: an account (written the one way, with the id a score is looked up under), a refusal with the
// sentence the person reads, or neither. Nothing is repaired. Text that is none of this coin's (a name, say) is answered with no words, for the browser to read. Pure.
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { pinnedToken } from '../../../../wallet/eth/tokens.js'
import { parseAddress, toChecksumAddress } from '../../../../wallet/sign-payloads/eth-address.js'
import type { EthAsset } from './assets.js'

export interface RecipientAnswer {
  readonly ok: boolean
  readonly address?: string
  readonly id?: string
  readonly words?: string
}

const UNREADABLE = 'This is not an address or a name Orivon can read.'
const CHECKSUM = 'This address has a mistake in its capital letters (its checksum), so it may be mistyped. Check it, or paste it again.'
const ZERO = 'This is the zero address. Money sent there is lost to everyone, so Orivon does not send to it.'
const TESTNET = 'This is a Bitcoin test network address. Orivon pays Bitcoin on the main network only.'
const BLANK_OR_CONTROL = /[\p{Cc}\s]/u
const EVM_SHAPE = /^0x[0-9a-fA-F]{40}$/

const refused = (words: string): RecipientAnswer => ({ ok: false, words })

/** Only the space character is taken off the ends: a line break or a no-break space around the text is text that cannot be read. */
function trimSpaces (text: string): string {
  let start = 0
  let end = text.length
  while (start < end && text.charCodeAt(start) === 0x20) start += 1
  while (end > start && text.charCodeAt(end - 1) === 0x20) end -= 1
  return text.slice(start, end)
}

export function readRecipient (asset: EthAsset, text: string): RecipientAnswer {
  const typed = trimSpaces(text)
  if (typed === '' || BLANK_OR_CONTROL.test(typed)) return refused(UNREADABLE)
  const bytes = parseAddress(typed)
  if (bytes !== null) {
    if (bytes.every((byte) => byte === 0)) return refused(ZERO)
    const address = toChecksumAddress(bytes)
    // Ether or any token sent to a token's contract on the chain being sent on is lost or reverted.
    const token = pinnedToken(asset.chainId, address)
    if (token !== undefined) return refused(`This is the address of the ${token.symbol} contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.`)
    return { ok: true, address, id: `caip10:eip155:${String(asset.chainId)}:${address.toLowerCase()}` }
  }
  const bitcoin = decodeAddress(typed)
  if (bitcoin !== null) return refused(bitcoin.network === 'mainnet' ? `This is a Bitcoin address, and you are sending ${asset.unit}. Choose BTC, or type an Ethereum address.` : TESTNET)
  return EVM_SHAPE.test(typed) ? refused(CHECKSUM) : { ok: false }
}

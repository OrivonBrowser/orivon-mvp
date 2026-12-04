// What the send form's "To" text is for an asset: an account of that asset's coin (written the one way), a name shaped to be looked up,
// or a refusal with its sentence. Nothing is repaired: a value that cannot be read as written is refused. A name is only shaped here;
// the router and the name resolver judge it.
import { recipientText } from '../../protocols/resolution/coin-types.js'
import { decodeAddress } from '../../wallet/btc/btc-address.js'
import { PINNED_TOKENS, pinnedToken } from '../../wallet/eth/tokens.js'
import type { SendAsset } from './send-assets.js'

/** `checksum`: capitals that do not match; `zero`: the zero address; `token-contract`: the contract of a token the wallet pins, on the chain being sent on; `other-coin`: an account of the other coin; `testnet`: a Bitcoin test network address; `no-coin`: a name for an asset no name can be paid in; `unreadable`: anything else. */
export type RecipientRefusal = 'checksum' | 'zero' | 'token-contract' | 'other-coin' | 'testnet' | 'no-coin' | 'unreadable'

export type RecipientReading =
  /** The account in EIP-55 case, or a Bitcoin address in lower case where its encoding has one. */
  | { readonly kind: 'address', readonly address: string }
  /** `name` is the typed text without the spaces around it; `ending` is its last label in lower case. */
  | { readonly kind: 'name', readonly name: string, readonly ending: string, readonly nonAscii: boolean }
  /** `words` is the sentence the person reads; it never holds the typed text. */
  | { readonly kind: 'refused', readonly reason: RecipientRefusal, readonly words: string }

const ETHEREUM_COIN = 60
const BITCOIN_COIN = 0
/** The longest name DNS-style text allows. */
const MAX_NAME_LENGTH = 253
const BLANK_OR_CONTROL = /[\p{Cc}\s]/u
const EVM_SHAPE = /^0x[0-9a-fA-F]{40}$/
const ASCII_LIMIT = 0x7f

/** `contract` names the token whose contract was typed, which is not always the asset being sent. */
function wordsOf (reason: RecipientRefusal, asset: SendAsset, contract: string): string {
  switch (reason) {
    case 'checksum': return 'This address has a mistake in its capital letters (its checksum), so it may be mistyped. Check it, or paste it again.'
    case 'zero': return 'This is the zero address. Money sent there is lost to everyone, so Orivon does not send to it.'
    case 'token-contract': return `This is the address of the ${contract} contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.`
    case 'other-coin':
      return asset.kind === 'bitcoin'
        ? `This is an Ethereum address, and you are sending ${asset.unit}. Choose an Ethereum asset, or type a Bitcoin address.`
        : `This is a Bitcoin address, and you are sending ${asset.unit}. Choose BTC, or type an Ethereum address.`
    case 'testnet': return 'This is a Bitcoin test network address. Orivon pays Bitcoin on the main network only.'
    case 'no-coin': return `Names cannot be looked up for ${asset.unit}. Type an address.`
    case 'unreadable': return 'This is not an address or a name Orivon can read.'
  }
}

function refused (reason: RecipientRefusal, asset: SendAsset, contract = ''): RecipientReading {
  return { kind: 'refused', reason, words: wordsOf(reason, asset, contract) }
}

/**
 * The symbol of the token whose contract `account` is, among those the wallet pins on the chain being sent on (every chain when the asset names none), or undefined.
 * Ether or any token sent to such a contract is lost or reverted, so it is never a recipient.
 */
function pinnedContractOf (account: string, asset: SendAsset): string | undefined {
  if (asset.chainId !== undefined) return pinnedToken(asset.chainId, account)?.symbol
  return PINNED_TOKENS.find((token) => token.contract.toLowerCase() === account.toLowerCase())?.symbol
}

/** Only the space character is taken off the ends: a line break or a no-break space around the text is text that cannot be read, not text to repair. */
function trimSpaces (text: string): string {
  let start = 0
  let end = text.length
  while (start < end && text.charCodeAt(start) === 0x20) start += 1
  while (end > start && text.charCodeAt(end - 1) === 0x20) end -= 1
  return text.slice(start, end)
}

function hasNonAscii (text: string): boolean {
  for (let at = 0; at < text.length; at += 1) if (text.charCodeAt(at) > ASCII_LIMIT) return true
  return false
}

/**
 * Reads the text typed as the recipient of `asset`. An account is judged for the kind of coin the asset is, so an asset no name can be paid in
 * still takes its addresses; a name is returned only for an asset with a coin type.
 */
export function readRecipient (text: string, asset: SendAsset): RecipientReading {
  const typed = trimSpaces(text)
  if (typed === '' || BLANK_OR_CONTROL.test(typed)) return refused('unreadable', asset)
  const bitcoin = asset.kind === 'bitcoin'
  const account = recipientText(bitcoin ? BITCOIN_COIN : ETHEREUM_COIN, typed)
  if (account === null) return refused('zero', asset)
  if (account !== undefined) {
    const contract = bitcoin ? undefined : pinnedContractOf(account, asset)
    return contract === undefined ? { kind: 'address', address: account } : refused('token-contract', asset, contract)
  }

  const other = decodeAddress(typed)
  if (other !== null) {
    if (other.network !== 'mainnet') return refused('testnet', asset)
    // A mainnet Bitcoin address the Bitcoin reading did not take is one it cannot vouch for: it is never repaired into one.
    return refused(bitcoin ? 'unreadable' : 'other-coin', asset)
  }
  if (EVM_SHAPE.test(typed)) return refused(bitcoin ? 'other-coin' : 'checksum', asset)

  const labels = typed.split('.')
  if (typed.length > MAX_NAME_LENGTH || labels.length < 2 || labels.includes('')) return refused('unreadable', asset)
  if (asset.coinType === undefined) return refused('no-coin', asset)
  return { kind: 'name', name: typed, ending: (labels[labels.length - 1] ?? '').toLowerCase(), nonAscii: hasNonAscii(typed) }
}

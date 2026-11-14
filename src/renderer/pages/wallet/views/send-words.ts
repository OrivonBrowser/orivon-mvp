// The words of the Send view: what the card says of who answered and whether it is proven, why a recipient was refused, how a send that went on is going, and what is wrong with an
// amount. Every name or account the person typed is drawn with its hidden characters spelled out, so text made of blanks cannot hide what is paid. Pure: a view draws what this returns.
import { parseUnits } from '../../../../payments/units.js'
import { spellHidden } from '../../../../standards/decoders/hidden-characters.js'
import { MAINNET_CHAIN_ID, SEPOLIA_CHAIN_ID, pinnedToken } from '../../../../wallet/eth/tokens.js'

export const SEND_PRIVATE_WORDS = 'Sending is not available in a private window. Open the wallet in a normal window to send.'
export const SEND_RECHECK_NOTE = 'Orivon looks the name up again right before you sign, and stops the send if the answer changed.'
export const NAME_CAUTION = 'This name has characters outside a to z, 0 to 9 and the hyphen. Some look like others: check every letter.'
export const TYPED_CARD_WORDS = 'An address you typed. Check every character before you send.'
export const LOOKING_UP_WORDS = 'Looking up...'
const STOPPED_WORDS = 'The send did not finish. Look at Activity before you try again.'
const EXPIRED_WORDS = 'This name was looked up too long ago: look it up again.'
const UNKNOWN_WORDS = 'Orivon could not read how the payment ended, so it may have been sent. Check Payments in progress, under the wallet button in the toolbar, before you send again.'

/** What main keeps of an answer and tells the page; `kind` is who answered (`orivon`, `installed`, `unknown`) or `typed` for an address nobody answered. */
export interface AnswerFace {
  readonly text: string
  readonly by?: string
  readonly proven: boolean
  readonly block?: number
  readonly kind: string
}

/** What the words need of an asset: its unit and the name of its chain (`Ethereum`, `Sepolia` or `Bitcoin`), which is the name of the coin in every sentence. */
export interface AssetFace {
  readonly unit: string
  readonly chain: string
}

/** Where a send's payment is, as main reads it; `txid` comes with `paid`. */
export interface StatusFace {
  readonly status: string
  readonly txid?: string
}

/** `text` as it is drawn: every character that draws as nothing or as a blank is written `\u{...}`. */
export const drawnText = (text: string): string => spellHidden(text)

/** A block number in groups of three, the same in every language. */
export const thousands = (count: number): string => String(Math.trunc(count)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

const withArticle = (coin: string): string => `${/^[AEIOU]/i.test(coin) ? 'an' : 'a'} ${coin}`

/** The caution for a name with a character outside `a-z`, `0-9`, the hyphen and the dot, or null. */
export function nameCaution (text: string): string | null {
  return /[^a-z0-9.-]/.test(text) ? NAME_CAUTION : null
}

/** Who answered, with the kind of answerer beside the name; null for an address the person typed. */
export function answererWords (answer: AnswerFace): string | null {
  if (answer.kind === 'typed' || answer.by === undefined) return null
  const by = drawnText(answer.by)
  if (answer.kind === 'orivon') return `${by} (Orivon's ENS)`
  if (answer.kind === 'installed') return `${by} (a name resolver you installed)`
  return by
}

/** Whether the answer is proven and, when it is not, whose word it is; null for an address the person typed. Only an answer main says is proven reads as proven. */
export function proofWords (answer: AnswerFace): string | null {
  if (answer.kind === 'typed') return null
  if (answer.proven) return `Proven: Orivon read it from Ethereum${answer.block === undefined ? '' : ` at block ${thousands(answer.block)}`}.`
  const by = drawnText(answer.by ?? 'Nobody')
  if (answer.kind === 'installed') return `Not proven. ${by}, a name resolver you installed, answered, and Orivon cannot check its answer.`
  if (answer.kind === 'orivon') return `Not proven. Orivon's ENS read it from ${by} without the light client.`
  return `Not proven. ${by} answered, and Orivon cannot check its answer.`
}

/** The dot and last label of a name, in lower case: the ending the lookup is routed by. */
const endingOf = (text: string): string => `.${(text.split('.').pop() ?? '').toLowerCase()}`

/** The chain a text typed for `asset` is judged on, for the one table of tokens the wallet pins. */
const chainIdOf = (asset: AssetFace): number => asset.chain === 'Sepolia' ? SEPOLIA_CHAIN_ID : MAINNET_CHAIN_ID

/**
 * The sentence for a lookup that gave no account: the code of how a name's lookup ended, or of why main refused a typed text. The words of a typed address are the ones
 * main's reading of it writes (`send-recipient.ts`), and never repeat the text.
 */
export function lookupRefusalWords (code: string, text: string, asset: AssetFace): string {
  const name = drawnText(text)
  switch (code) {
    case 'no-account': return `${name} has no ${asset.chain} account, so nothing can be sent to it.`
    case 'invalid': return `Orivon cannot pay ${name}: its name resolver does not take it as a name, or answered something that is not ${withArticle(asset.chain)} account.`
    case 'unavailable': return `Nobody answered which account ${name} is paid to. No resolver you have answers names ending in ${drawnText(endingOf(text))}, or the first one is off or not working.`
    case 'timeout': return 'Your name resolver did not answer in time. Try again.'
    case 'limit': return 'Orivon is answering too many lookups right now. Try again in a moment.'
    case 'closed': return 'The lookup ended before it was answered. Try again.'
    case 'checksum': return 'This address has a mistake in its capital letters (its checksum), so it may be mistyped. Check it, or paste it again.'
    case 'zero': return 'This is the zero address. Money sent there is lost to everyone, so Orivon does not send to it.'
    case 'token-contract': {
      const symbol = pinnedToken(chainIdOf(asset), text)?.symbol
      return `This is the address of ${symbol === undefined ? "a token's" : `the ${symbol}`} contract, not an account. Whatever is sent there cannot be taken back, so Orivon does not send to it.`
    }
    case 'other-coin':
      return asset.chain === 'Bitcoin'
        ? `This is an Ethereum address, and you are sending ${asset.unit}. Choose an Ethereum asset, or type a Bitcoin address.`
        : `This is a Bitcoin address, and you are sending ${asset.unit}. Choose BTC, or type an Ethereum address.`
    case 'testnet': return 'This is a Bitcoin test network address. Orivon pays Bitcoin on the main network only.'
    case 'no-coin': return `Names cannot be looked up for ${asset.unit}. Type an address.`
    case 'unreadable': return 'This is not an address or a name Orivon can read.'
    default: return 'Orivon could not look this up, so nothing can be sent.'
  }
}

/** The sentence for the coin of an asset when no Account can pay it. */
export const noFromWords = (asset: AssetFace): string => `No account can send ${asset.chain === 'Bitcoin' ? 'Bitcoin' : asset.unit} yet. Create or import one under Accounts.`

/** Where a send is, or why it ended; `name` is the name it pays, or null for an address that was typed. */
export function sendStatusWords (status: StatusFace, name: string | null): string {
  const shown = name === null ? 'the name' : drawnText(name)
  switch (status.status) {
    case 'asking': return 'Waiting for your answer in the payment sheet.'
    case 'paying': return 'Sending. This can take a moment.'
    case 'paid': return typeof status.txid === 'string' && status.txid !== '' ? `Sent. Transaction ${drawnText(status.txid)}.` : STOPPED_WORDS
    case 'denied': return 'The send was cancelled. Nothing was sent.'
    case 'changed': return `The account ${shown} is paid to changed after you looked it up. Nothing was sent. Look the name up again before you send.`
    case 'unread': return `Orivon could not ask about ${shown} again, so nothing was sent. Try again when its name resolver answers.`
    case 'expired': return EXPIRED_WORDS
    case 'unknown': return UNKNOWN_WORDS
    default: return STOPPED_WORDS
  }
}

/** Why a send could not start, from the reason main gave. */
export function beginRefusalWords (reason: string): string {
  switch (reason) {
    case 'stale': return EXPIRED_WORDS
    case 'busy': return 'A payment is already waiting in this tab. Answer it first.'
    case 'denied': return 'Orivon did not see you press Continue in this tab. Nothing was sent. Press it again.'
    case 'invalid': return 'Orivon cannot send that amount. Nothing was sent.'
    case 'unavailable': return 'Sending is not ready yet. Try again in a moment.'
    default: return 'The send could not start. Nothing was sent.'
  }
}

/** Whether the amount typed is one a send can carry; `words` says what is wrong, and is null while nothing is typed. */
export function readAmount (text: string, asset: { readonly unit: string, readonly decimals: number }): { readonly ok: true } | { readonly ok: false, readonly words: string | null } {
  if (text === '') return { ok: false, words: null }
  const read = parseUnits(text, asset.decimals)
  if (read.ok) return { ok: true }
  switch (read.reason) {
    case 'too-precise': return { ok: false, words: `${asset.unit} goes to ${String(asset.decimals)} decimal ${asset.decimals === 1 ? 'place' : 'places'} at most.` }
    case 'zero': return { ok: false, words: 'The amount must be more than zero.' }
    case 'too-large': return { ok: false, words: 'That amount is too large.' }
    case 'malformed': return { ok: false, words: 'Type the amount as a plain number, such as 0.5.' }
  }
}

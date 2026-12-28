// What the send form's "To" text is for an asset: an account, as the asset's Crypto judges and writes it, a name shaped to be looked up, or a refusal with its sentence. Nothing is repaired:
// the text goes to the Crypto as typed, without the spaces at its ends. A name is only shaped here; the router and the name resolver judge it, and no account of a coin has a dot.
import type { Answer, Recipient } from './crypto-money.js'
import type { SendAsset } from './send-assets.js'

/** `recipient`: the Crypto's own refusal, in its words; `no-coin`: a name for an asset no name can be paid in; `unjudged`: no Crypto answered; `unreadable`: anything else. */
export type RecipientRefusal = 'recipient' | 'no-coin' | 'unjudged' | 'unreadable'

export type RecipientReading =
  /** The account in the one spelling its Crypto writes. */
  | { readonly kind: 'address', readonly address: string }
  /** `name` is the typed text without the spaces around it; `ending` is its last label in lower case. */
  | { readonly kind: 'name', readonly name: string, readonly ending: string, readonly nonAscii: boolean }
  /** `words` is the sentence the person reads; it never holds the typed text. */
  | { readonly kind: 'refused', readonly reason: RecipientRefusal, readonly words: string }

/** The Crypto's `recipient` for an asset. */
export type JudgeRecipient = (asset: SendAsset, text: string) => Promise<Answer<Recipient>>

/** The longest name DNS-style text allows. */
const MAX_NAME_LENGTH = 253
const BLANK_OR_CONTROL = /[\p{Cc}\s]/u
const ASCII_LIMIT = 0x7f

const UNREADABLE = 'This is not an address or a name Orivon can read.'
const UNJUDGED = 'Orivon could not look this up, so nothing can be sent.'

const refused = (reason: RecipientRefusal, words: string): Extract<RecipientReading, { kind: 'refused' }> => ({ kind: 'refused', reason, words })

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

/** An account a name's lookup answered, as its Crypto writes it, or why the Crypto does not take it. */
export async function accountOf (account: string, asset: SendAsset, judge: JudgeRecipient): Promise<Extract<RecipientReading, { kind: 'address' | 'refused' }>> {
  const answer = await judge(asset, account)
  if (!answer.ok) return refused('unjudged', UNJUDGED)
  if (answer.value.ok) return { kind: 'address', address: answer.value.address }
  return refused('recipient', answer.value.words ?? UNREADABLE)
}

/**
 * Reads the text typed as the recipient of `asset`. The Crypto says whether it is an account of the asset's coin, so an asset no name can be paid in still takes its addresses; a name is
 * returned only for an asset with a coin type.
 */
export async function readRecipient (text: string, asset: SendAsset, judge: JudgeRecipient): Promise<RecipientReading> {
  const typed = trimSpaces(text)
  if (typed === '' || BLANK_OR_CONTROL.test(typed)) return refused('unreadable', UNREADABLE)
  const answer = await judge(asset, typed)
  if (!answer.ok) return refused('unjudged', UNJUDGED)
  if (answer.value.ok) return { kind: 'address', address: answer.value.address }

  const labels = typed.split('.')
  if (typed.length <= MAX_NAME_LENGTH && labels.length >= 2 && !labels.includes('')) {
    if (asset.coinType === undefined) return refused('no-coin', `Names cannot be looked up for ${asset.unit}. Type an address.`)
    return { kind: 'name', name: typed, ending: (labels[labels.length - 1] ?? '').toLowerCase(), nonAscii: hasNonAscii(typed) }
  }
  return answer.value.words === undefined ? refused('unreadable', UNREADABLE) : refused('recipient', answer.value.words)
}

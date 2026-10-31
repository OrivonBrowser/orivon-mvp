// What a `bitcoin:` link asks, decided from the link alone: pay a stated amount to an address on the chain, or say why the
// browser cannot. The grammar is `../../protocols/links/bip321.ts`'s; nothing here reads a link again. Every sentence the
// person is told is in this file, so the words of the payment sheet's notices are read in one place. Pure.
import type { BitcoinNetwork, BitcoinUri } from '../../protocols/links/bip321.js'
import { formatBtc } from '../../wallet/btc/btc-decoder.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'

/** The heading of every notice a link raises. */
export const LINK_NOTICE_TITLE = 'Bitcoin payment link'

/** What the person is told instead of being asked. */
export interface LinkNotice {
  readonly title: string
  readonly message: string
}

/** The question that tells the person `notice` about the page `origin`, with one button that closes it. */
export function noticeQuestion (origin: string, notice: LinkNotice): QuestionSpec {
  return { kind: 'notice', origin, title: notice.title, message: notice.message, buttons: ['Close'], cancelId: 0 }
}

export const PRIVATE_WORDS = 'Payments are not available in a private window.'
export const LIGHTNING_WORDS = 'This link asks for a Lightning payment. Orivon cannot pay over Lightning yet.'
export const NO_ROUTE_WORDS = 'This link asks to be paid in a way Orivon cannot pay yet.'
export const NO_AMOUNT_WORDS = 'This link does not say how much to send, and Orivon cannot ask for an amount yet.'
export const NO_ACCOUNT_WORDS = 'Orivon could not reach your wallet account. Nothing was sent.'
export const NO_FEES_WORDS = 'Orivon could not read the current Bitcoin fees. Nothing was sent.'
export const NO_COINS_WORDS = 'Orivon could not read the coins at your address. Nothing was sent.'
export const NOT_BUILT_WORDS = 'Orivon could not build this payment: the coins at your address may not cover the amount and the fee. Nothing was sent.'
export const NOT_PREPARED_WORDS = 'Orivon could not prepare this payment from the coins at your address. Nothing was sent.'
export const FRAMED_WORDS = 'This link is in a frame from another site, so Orivon will not ask you to pay it here. Nothing was sent.'
export const NOT_SENT_WORDS = 'The payment was signed, but Orivon could not confirm that the network took it. Look at your history before paying again.'

/** Which words the link's own network gets: the three a payment address can be for. */
const NETWORK_WORDS: Readonly<Record<BitcoinNetwork, string>> = {
  mainnet: 'the main Bitcoin network',
  testnet: 'the Bitcoin test network',
  regtest: 'a local Bitcoin test network'
}

export const wrongNetworkWords = (link: BitcoinNetwork, wallet: BitcoinNetwork): string =>
  `This link is for ${NETWORK_WORDS[link]}, and your wallet is set up for ${NETWORK_WORDS[wallet]}. Nothing was sent.`

export const notEnoughWords = (sats: number): string =>
  `Your wallet does not hold enough confirmed Bitcoin at its address to send ${formatBtc(BigInt(sats))} BTC and pay the fee. Nothing was sent.`

export const sentWords = (sats: number, txid: string): string => `Sent ${formatBtc(BigInt(sats))} BTC. Transaction ${txid.slice(0, 16)}...`

export type LinkPlan =
  | {
    readonly kind: 'pay'
    readonly address: string
    readonly sats: number
    readonly network: BitcoinNetwork
    /** The link's label and message, joined: words the page chose, for a row that says so. */
    readonly says: string | undefined
  }
  | { readonly kind: 'say', readonly words: string }

/** The label and the message of a link as one line, or undefined when it has neither. */
function saysOf (link: BitcoinUri): string | undefined {
  const parts = [link.label, link.message].filter((part): part is string => part !== undefined && part !== '')
  return parts.length === 0 ? undefined : parts.join(': ')
}

/**
 * The on-chain address a link names: its path, else the first segwit address a `bc=` or `tb=` parameter gives. A link with
 * several instructions is paid by the first this wallet can pay, and the on-chain one is.
 */
function addressOf (link: BitcoinUri): string | undefined {
  return link.address ?? link.segwit[0]
}

export function planOf (link: BitcoinUri, privateSession: boolean): LinkPlan {
  if (privateSession) return { kind: 'say', words: PRIVATE_WORDS }
  const address = addressOf(link)
  if (address === undefined) return { kind: 'say', words: link.lightning !== undefined || link.lno !== undefined ? LIGHTNING_WORDS : NO_ROUTE_WORDS }
  if (link.amountSats === undefined || link.amountSats <= 0) return { kind: 'say', words: NO_AMOUNT_WORDS }
  return { kind: 'pay', address, sats: link.amountSats, network: link.network ?? 'mainnet', says: saysOf(link) }
}

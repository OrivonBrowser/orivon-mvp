// The facts a person confirms before a Bitcoin payload is signed, read from the payload alone: a PSBT or a BIP-322
// message request. Which outputs are the person's own, and which network the addresses are shown for, come from a
// context the wallet installs; with none, every output is shown as a payment. See README.md's Design notes.
import { hex } from '@scure/base'
import { clipDrawn, spellQuoted } from '../../../standards/decoders/hidden-characters.js'
import { encodeAddress, scriptKind, decodeAddress, type BtcNetwork } from './btc-address.js'
import { readMessagePayload } from './message-frame.js'
import { BTC_PSBT, BTC_SWAP_REFUND } from './payload-types.js'
import { estimateVSize, isMessageProof, readPsbt, signalsReplacement, viewInputsForFee, viewOutputs, type OutputView } from './psbt-inspect.js'

export type BtcRisk = 'low' | 'medium' | 'high' | 'severe'

/** What only the wallet knows. `owns` answers for an output script; both are read each time a payload is decoded. */
export interface BtcDecoderContext {
  readonly owns?: (script: Uint8Array) => boolean
  readonly network?: BtcNetwork
}

/** Fee above this share of what is sent, or above this rate, is called out. */
export const HIGH_FEE_SHARE = 0.1
export const HIGH_FEE_RATE = 500
const MAX_SHOWN_PAYMENTS = 3
const MAX_FACTS = 500
const MAX_NOTE = 60
/** A message longer than this many drawn characters is rated High, with a caution that names its length. */
const LONG_MESSAGE = 500
const SATS_PER_BTC = 100_000_000n
/** A control character makes a note or a message something other than text; any other character that draws as nothing or as a blank is spelled out. */
const CONTROL = /\p{Cc}/u
const WRITTEN_BREAKS: ReadonlyMap<string, string> = new Map([['\n', '\\n'], ['\r', '\\r'], ['\t', '\\t']])

/** One character of a quoted text as it is drawn: a line break or a tab written out, a quote and a backslash escaped, and any other character that draws as nothing or as a blank spelled as \u{...}. */
const drawnChar = (char: string): string => WRITTEN_BREAKS.get(char) ?? spellQuoted(char)

/** `text` in double quotes, cut where its drawing passes `max` characters; `cut` says whether it was. */
function quotedText (text: string, max: number): { quoted: string, cut: boolean } {
  const { text: start, cut } = clipDrawn(text.replace(/[^\S\n\r\t\uFEFF]+/gu, ' '), max, drawnChar)
  return { quoted: `"${start}${cut ? '...' : ''}"`, cut }
}

let installed: BtcDecoderContext = {}

/** Installs what the wallet knows (or clears it with null). */
export function setBtcDecoderContext (context: BtcDecoderContext | null): void {
  installed = context ?? {}
}

/** Satoshis as bitcoin, with no trailing zeros: 150000000 is "1.5". */
export function formatBtc (sats: bigint): string {
  const whole = sats / SATS_PER_BTC
  const fraction = (sats % SATS_PER_BTC).toString().padStart(8, '0').replace(/0+$/, '')
  return fraction === '' ? whole.toString() : `${whole.toString()}.${fraction}`
}

const grouped = (value: bigint): string => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')

interface Payment {
  readonly amount: bigint
  readonly to: string
}

interface Analysis {
  readonly payments: readonly Payment[]
  readonly toYou: bigint
  readonly notes: readonly string[]
  readonly burned: bigint
  /** The fee in satoshis, or null when an input amount is not proven. */
  readonly fee: bigint | null
  readonly vsize: number
  readonly shareOfSent: number | null
  readonly rate: number | null
  readonly replaceable: boolean
  readonly lockTime: number
  readonly unprovenInputs: number
  readonly contradictory: boolean
  readonly spendsMoreThanItHolds: boolean
  /** An input is spent through a script, as the refund of a swap is: the coins are taken back by the time lock, not moved by the person's key alone. */
  readonly scriptPath: boolean
  readonly risk: BtcRisk
}

/** The text of an OP_RETURN output that holds one push of printable UTF-8, or a count of its bytes. */
function noteOf (script: Uint8Array): string {
  const opcode = script[1]
  let start = 2
  let length = opcode ?? 0
  if (opcode === 0x4c) { length = script[2] ?? 0; start = 3 }
  if (opcode === undefined) return 'an empty data output'
  if (opcode > 0x4c || script.length !== start + length) return `${String(Math.max(script.length - 1, 0))} bytes of data`
  const data = script.subarray(start)
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
    if (text.length > 0 && !CONTROL.test(text)) return `the note ${quotedText(text, MAX_NOTE).quoted}`
  } catch { /* not text */ }
  return `${String(data.length)} bytes of data`
}

function where (output: OutputView, network: BtcNetwork): string {
  return encodeAddress(output.script, network) ?? `a script with no address (${hex.encode(output.script.subarray(0, 20))}${output.script.length > 20 ? '...' : ''})`
}

function analyse (tx: NonNullable<ReturnType<typeof readPsbt>>, context: BtcDecoderContext): Analysis {
  const views = viewInputsForFee(tx)
  const outputs = viewOutputs(tx)
  const network = context.network ?? 'mainnet'
  const payments: Payment[] = []
  const notes: string[] = []
  let toYou = 0n
  let burned = 0n
  let sent = 0n
  let held = 0n
  for (const output of outputs) {
    held += output.amount
    if (scriptKind(output.script) === 'op-return') {
      notes.push(noteOf(output.script))
      burned += output.amount
    } else if (context.owns?.(output.script) === true) {
      toYou += output.amount
    } else {
      payments.push({ amount: output.amount, to: where(output, network) })
      sent += output.amount
    }
  }
  const unprovenInputs = views.filter((view) => view.amount === null).length
  const contradictory = views.some((view) => view.contradictory)
  const total = views.reduce((sum, view) => sum + (view.amount ?? 0n), 0n)
  const fee = unprovenInputs === 0 ? total - held : null
  const spendsMoreThanItHolds = fee !== null && fee < 0n
  const vsize = estimateVSize(tx, views)
  const base = sent > 0n ? sent : held
  const feeKnown = fee !== null && fee >= 0n
  const shareOfSent = feeKnown && base > 0n ? Number((fee * 10_000n) / base) / 10_000 : null
  const rate = feeKnown ? Number(fee) / vsize : null
  const expensive = (shareOfSent !== null && shareOfSent > HIGH_FEE_SHARE) || (rate !== null && rate > HIGH_FEE_RATE) || (feeKnown && base === 0n && fee > 0n)
  const risk: BtcRisk = unprovenInputs > 0 || contradictory || spendsMoreThanItHolds ? 'severe' : payments.length > 0 || burned > 0n || expensive ? 'high' : 'medium'
  const scriptPath = views.some((view) => (tx.getInput(view.index).tapLeafScript?.length ?? 0) > 0)
  return { payments, toYou, notes, burned, fee, vsize, shareOfSent, rate, replaceable: signalsReplacement(views), lockTime: tx.lockTime, unprovenInputs, contradictory, spendsMoreThanItHolds, scriptPath, risk }
}

function paymentText (payments: readonly Payment[], shown: number): string {
  const parts = payments.slice(0, shown).map((payment) => `${formatBtc(payment.amount)} BTC to ${payment.to}`)
  const rest = payments.slice(shown)
  if (rest.length > 0) parts.push(`${String(rest.length)} more ${rest.length === 1 ? 'payment' : 'payments'} worth ${formatBtc(rest.reduce((sum, payment) => sum + payment.amount, 0n))} BTC`)
  return `Send ${parts.join(', ')}`
}

function feeText (found: Analysis): string {
  if (found.fee === null) return `The fee cannot be checked, because the amount of ${String(found.unprovenInputs)} ${found.unprovenInputs === 1 ? 'input is' : 'inputs are'} not proven`
  if (found.fee < 0n) return 'It spends more than its inputs hold'
  const rate = found.rate === null ? '' : `${found.rate.toFixed(1).replace(/\.0$/, '')} sat/vB`
  const share = found.shareOfSent === null ? '' : `${(found.shareOfSent * 100).toFixed(1).replace(/\.0$/, '')}% of the amount`
  return `Fee ${grouped(found.fee)} sats (${[rate, share].filter((part) => part !== '').join(', ')})`
}

function lockText (lockTime: number): string {
  return lockTime < 500_000_000 ? `Not valid before block ${String(lockTime)}` : `Not valid before ${new Date(lockTime * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** What is wrong with the transaction, as the words that follow `Warning: ` in the facts line. */
function warningsOf (found: Analysis): string[] {
  const warnings: string[] = []
  if (found.contradictory) warnings.push('the inputs contradict themselves, so nothing here can be trusted')
  if (found.fee !== null && found.fee >= 0n && ((found.shareOfSent ?? 0) > HIGH_FEE_SHARE || (found.rate ?? 0) > HIGH_FEE_RATE)) warnings.push('the fee is very high')
  if (found.fee !== null && found.fee > 0n && found.payments.length === 0 && found.toYou === 0n) warnings.push('the fee is very high')
  if (found.burned > 0n) warnings.push(`${formatBtc(found.burned)} BTC is destroyed by a data output`)
  return warnings
}

/** The data outputs in words, the first `shown` of them said and the rest counted. */
function notesText (notes: readonly string[], shown: number): string {
  const rest = notes.length - shown
  const counted = rest === 0 ? [] : [`${String(rest)}${shown > 0 ? ' more' : ''} data ${rest === 1 ? 'output' : 'outputs'}`]
  return `Includes ${[...notes.slice(0, shown), ...counted].join(' and ')}`
}

function factsOf (found: Analysis): string | null {
  const warnings = warningsOf(found).map((text) => `Warning: ${text}`)
  // Data outputs are whatever the page put there, as many as it likes: they give way before the payments, the total and the fee do.
  for (const notesShown of [found.notes.length, 1, 0]) {
    for (let shown = MAX_SHOWN_PAYMENTS; shown >= 1; shown -= 1) {
      const parts = [
        ...warnings,
        found.payments.length > 0 ? paymentText(found.payments, shown) : found.toYou > 0n && found.scriptPath ? `Take back ${formatBtc(found.toYou)} BTC that a swap holds for you, through its time lock` : found.toYou > 0n ? 'Move coins between your own addresses' : 'Nothing is sent and nothing comes back to you, so the coins go to the fee',
        ...(found.toYou > 0n && found.payments.length > 0 ? [`${formatBtc(found.toYou)} BTC comes back to you`] : []),
        ...(found.notes.length > 0 ? [notesText(found.notes, Math.min(notesShown, found.notes.length))] : []),
        feeText(found),
        ...(found.replaceable ? ['Can be replaced by a higher fee'] : []),
        ...(found.lockTime > 0 ? [lockText(found.lockTime)] : [])
      ]
      const facts = `${parts.join('. ')}.`
      if (facts.length <= MAX_FACTS) return facts
    }
  }
  return null
}

export interface BtcMessageFacts {
  /** Says which address the message proves, and holds nothing the page wrote. */
  readonly headline: string
  /** The message as the sheet draws it, or what it is when it is not text. */
  readonly subject: string
  /** What to take care about when the message is long. */
  readonly caution?: string
  readonly risk: 'medium' | 'high'
}

/** The facts of a BIP-322 or BIP-137 message request, or null for a payload that is none. */
export function readBtcMessage (payload: Uint8Array): BtcMessageFacts | null {
  const frame = readMessagePayload(payload)
  const decoded = frame === null ? null : decodeAddress(frame.address)
  const kind = decoded === null ? null : scriptKind(decoded.script)
  if (frame === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return null
  let shown: string
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(frame.message)
    shown = CONTROL.test(text.replace(/[\n\r\t]/g, '')) ? '' : text
  } catch {
    shown = ''
  }
  const headline = `Prove you control ${frame.address} by signing a message.`
  if (shown === '' && frame.message.length > 0) return { headline, subject: `It is a message of ${String(frame.message.length)} bytes that is not plain text.`, risk: 'medium' }
  // Whole: the frame caps a message at 64 KiB, and no byte of it draws as more than five characters, which a row of the sheet holds.
  const { quoted } = quotedText(shown, Number.MAX_SAFE_INTEGER)
  const subject = `Message: ${quoted}.`
  if (quoted.length - 2 > LONG_MESSAGE) return { headline, subject, caution: `The message is ${String(quoted.length - 2)} characters: read it to the end`, risk: 'high' }
  return { headline, subject, risk: 'medium' }
}

function messageFacts (payload: Uint8Array): string | null {
  const found = readBtcMessage(payload)
  return found === null ? null : `${found.headline} ${found.subject} This moves no coins.`
}

/** The decoder behind the code's `decoder` field: facts for a PSBT or a BIP-322 request, or null when it is neither. */
export function decodeBtc (payload: Uint8Array): string | null {
  const tx = readPsbt(payload)
  if (tx !== null) return isMessageProof(tx) ? null : factsOf(analyse(tx, installed))
  return messageFacts(payload)
}

/** How risky the payload is on what the decoder reads from it, with the wallet's own context; `severe` for anything it cannot make sense of. */
export function btcPayloadRiskWith (payload: Uint8Array, context: BtcDecoderContext): BtcRisk {
  const tx = readPsbt(payload)
  if (tx !== null) return isMessageProof(tx) ? 'severe' : analyse(tx, context).risk
  return readBtcMessage(payload)?.risk ?? 'severe'
}

/** What the browser's own reading of a PSBT warns of, each once and as the words of its `Warning: ` lines: nothing for a payload that is no PSBT. The sheet draws them as the browser's cautions, whatever an installed Crypto says of the same request. */
export function btcReadingWarnings (payload: Uint8Array, context: BtcDecoderContext): readonly string[] {
  const tx = readPsbt(payload)
  return tx === null ? [] : [...new Set(warningsOf(analyse(tx, context)))]
}

// The two payload types that carry a PSBT; a message request has no outputs or fee to warn of.

/** `btcPayloadRiskWith` with the context the wallet installed. */
export function btcPayloadRisk (payload: Uint8Array): BtcRisk {
  return btcPayloadRiskWith(payload, installed)
}

/** A decoder bound to its own context, for a test or a second wallet. */
export function createBtcDecoder (context: BtcDecoderContext): (payload: Uint8Array) => string | null {
  return (payload) => {
    const tx = readPsbt(payload)
    if (tx === null) return messageFacts(payload)
    return isMessageProof(tx) ? null : factsOf(analyse(tx, context))
  }
}

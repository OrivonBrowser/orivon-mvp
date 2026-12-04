// What a link scheme that opens payments answers when the browser asks it what a link asks to be paid (`LINK_PAYMENT_0_1`'s `read`), checked before anything is shown or used.
// The row's answer is its word and nothing more: the module's shape has already been held, so this file holds what the shape cannot say. Exactly one of the request and the words is set; the words are
// plain and bounded, as the row spoke them; and every destination the request names (an address, an invoice) is written in the link itself, so a row can read a link its own way but can never
// send the person's money somewhere the link did not name. The amount is the one thing left to the row's reading (an amount the link states, or one an invoice states, the payment gate reads again);
// the sheet shows it with the page that held the link before anything is sent. Pure.
import type { PaymentAccept, PaymentRequest } from '../../contracts/index.js'
import { hasHidden } from '../../standards/decoders/hidden-characters.js'

/** The most words a row may say instead of a payment: the bound `LINK_PAYMENT_0_1` gives `says`. */
export const MAX_SAYS = 200

/** What the browser makes of a row's answer. A wrong answer is a strike against the row, never shown. */
export type LinkReading =
  | { readonly kind: 'pay', readonly request: PaymentRequest }
  | { readonly kind: 'say', readonly words: string }
  | { readonly kind: 'wrong', readonly why: string }

const wrong = (why: string): LinkReading => ({ kind: 'wrong', why })
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** The link as it may be searched: as written, and with its escapes undone where they undo, in lower case. */
function readable (link: string): readonly string[] {
  const texts = [link.toLowerCase()]
  try {
    texts.push(decodeURIComponent(link).toLowerCase())
  } catch {
    // A link that is not a valid escape sequence has only its written form.
  }
  return texts
}

/** Whether `text` is written in the link. Case is not compared: an address may be spelled in capitals in a link and read in lower case. */
const names = (texts: readonly string[], text: string): boolean => text.length > 0 && texts.some((link) => link.includes(text.toLowerCase()))

function acceptOf (raw: unknown, texts: readonly string[]): PaymentAccept | string {
  const accept = record(raw)
  if (accept === undefined) return 'a way to be paid that is not an object'
  const { coin, to, ...rest } = accept
  if (typeof coin !== 'string' || typeof to !== 'string') return 'a way to be paid with no coin or no address'
  if (!names(texts, to)) return 'a way to be paid to an address the link does not contain'
  const others: Record<string, string> = {}
  for (const [key, value] of Object.entries(rest)) {
    if (value === undefined) continue
    if (typeof value !== 'string' || !names(texts, value)) return 'a way to be paid by something the link does not contain'
    others[key] = value
  }
  return { ...others, code: coin, to }
}

/** Reads `answer`, the value `read` gave for `link`. */
export function readLinkAnswer (answer: unknown, link: string): LinkReading {
  const reply = record(answer)
  if (reply === undefined) return wrong('an answer that is not an object')
  const { request, says } = reply
  const asked = request !== null && request !== undefined
  const said = says !== null && says !== undefined
  if (asked === said) return wrong('an answer that is not exactly one of a request and words')
  if (said) {
    if (typeof says !== 'string' || says.trim() === '' || says.length > MAX_SAYS || hasHidden(says)) return wrong('words that are empty, long or hold a character that draws as nothing')
    return { kind: 'say', words: says }
  }
  const asking = record(request)
  const amount = record(asking?.amount)
  const accepts = asking?.accepts
  if (asking === undefined || amount === undefined || typeof amount.value !== 'string' || typeof amount.unit !== 'string' || !Array.isArray(accepts)) return wrong('a request that is not an amount and ways to be paid')
  const texts = readable(link)
  const ways: PaymentAccept[] = []
  for (const raw of accepts) {
    const way = acceptOf(raw, texts)
    if (typeof way === 'string') return wrong(way)
    ways.push(way)
  }
  const reference = asking.reference
  if (reference !== undefined && typeof reference !== 'string') return wrong('a reference that is not text')
  return { kind: 'pay', request: { amount: { value: amount.value, unit: amount.unit }, accepts: ways, ...(reference === undefined ? {} : { reference }) } }
}

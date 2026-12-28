// What the links row of the wallet package answers to `LINK_PAYMENT_0_1`: what a `bitcoin:` link asks to be paid, in the module's shape. It is given the link alone, never the page that held it. The browser has
// already held the link to its link-scheme file; this reads it again with the BIP-321 reader (`bip321.ts`) and decides what it asks (`plan.ts`). It signs and sends nothing: the browser opens the payment sheet.
import { parseBitcoinUri } from './bip321.js'
import { planOf } from './plan.js'

/** The module's answer: exactly one of the request and the words is set. */
export interface LinkReading {
  readonly request: {
    readonly amount: { readonly value: string, readonly unit: string }
    readonly accepts: ReadonlyArray<{ readonly coin: string, readonly to: string, readonly lightning?: string }>
    readonly reference?: string
  } | null
  readonly says: string | null
}

export const UNREADABLE_WORDS = 'This link is not one Orivon can read as a Bitcoin payment. Nothing was sent.'

/** What `link` asks, at the time `now` (an invoice that has expired is not offered). */
export function readLink (link: string, now: number): LinkReading {
  const parsed = parseBitcoinUri(link)
  if (!parsed.ok) return { request: null, says: UNREADABLE_WORDS }
  const plan = planOf(parsed.value, now)
  if (plan.kind === 'say') return { request: null, says: plan.words }
  const { amount, accepts, reference } = plan.request
  return {
    request: {
      amount: { value: amount.value, unit: amount.unit },
      accepts: accepts.map((accept) => ({ coin: accept.code, to: accept.to, ...(accept.lightning === undefined ? {} : { lightning: accept.lightning }) })),
      ...(reference === undefined ? {} : { reference })
    },
    says: null
  }
}

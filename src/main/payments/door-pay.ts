// The `pay` step of a page door: an order an integration's `page` built, paid through the gate and the sheet a page's `orivon.pay` passes (`pay-request.ts`), for the origin of the
// page, so the site's right to ask, the person's click, one sheet per tab and the private-window notice are the same. It answers the receipt, and rejects with the code of what went
// wrong: `denied`, `limit`, `unavailable`, `invalid`, else `internal`. The amount the sheet shows is the integration's word, so the order is held here to what is paid: one price, in the
// very asset every way pays, the same by each, and the one an invoice among them asks. The sheet names who read it, and an order that is not so is counted against that integration.
import { fail } from '../../broker/errors.js'
import type { CompatTools } from '../../broker/transport/control-ctx.js'
import type { StandardCode } from '../../contracts/index.js'
import { parseUnits } from '../../payments/units.js'
import type { PaymentAsk } from '../../payments/types.js'
import { invoicesFor } from '../../standards/coins/index.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { invoiceAmountOf } from './link-answer.js'
import { listedDecimalsOf } from './pay-offer.js'
import type { PayOffer } from './pay-offer.js'
import type { PayRequests, TakenInput } from './pay-request.js'

const MAX_ACCEPTS = 8
const WORD = /^[A-Za-z0-9_@.+$-]{1,64}$/
const AMOUNT = /^\d{1,30}(?:\.\d{1,30})?$/
const MAX_TARGET = 4096
/** How many members of one way to be paid are carried to the sheet besides its asset and amount: the address and what stands for it. */
const MAX_WAYS = 4

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const word = (value: unknown): value is string => typeof value === 'string' && WORD.test(value)
const target = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_TARGET

/** The integration that wrote an order: the name of its row, the codes its door may name, and how a wrong order is counted against it. */
export interface OrderedBy {
  readonly name: string
  readonly codes: readonly StandardCode[]
  readonly strike: (reason: string) => void
}

/** The forms of invoice the browser reads the amount of, in thousandths of the coin's smallest whole part. */
const INVOICE_FORMS: Readonly<Record<string, typeof invoiceAmountOf>> = { bolt11: invoiceAmountOf }

/** The form and the amount of a text that is an invoice; undefined for any other text. */
function invoiceOf (text: string): { readonly form: string, readonly amount: bigint | null } | undefined {
  for (const [form, amountOf] of Object.entries(INVOICE_FORMS)) {
    const amount = amountOf(text)
    if (amount !== undefined) return { form, amount }
  }
  return undefined
}

/** Whether every invoice among the texts of a way is one the way's coin is asked with, for exactly `units`, and a payment by invoice alone is to one. */
function invoicesAgree (taken: ReturnType<typeof invoicesFor>, ways: Readonly<Record<string, string>>, units: bigint): boolean {
  if (taken?.only === true && invoiceOf(ways['to'] as string) === undefined) return false
  return Object.values(ways).every((text) => {
    const invoice = invoiceOf(text)
    return invoice === undefined || (invoice.form === taken?.form && invoice.amount === units * 1000n)
  })
}

/** The offer and the ask of an order, or undefined when it is not `{ unit, accepts, deadlineAt }` with one price that is what each way pays. */
export function orderOf (value: PlainValue, codes: readonly string[]): { readonly offer: PayOffer, readonly ask: PaymentAsk } | undefined {
  const order = record(value)
  const unit = record(order?.['unit'])
  const accepts = order?.['accepts']
  const deadlineAt = order?.['deadlineAt']
  if (order === undefined || unit === undefined || !word(unit['symbol']) || !Number.isSafeInteger(unit['decimals']) || (unit['decimals'] as number) < 0 || (unit['decimals'] as number) > 36) return undefined
  if (!Array.isArray(accepts) || accepts.length === 0 || accepts.length > MAX_ACCEPTS || !Number.isSafeInteger(deadlineAt)) return undefined
  const symbol = unit['symbol']
  const decimals = unit['decimals'] as number
  // The unit is named without a test network (`USDC@sepolia` is priced in USDC), which is how a page's request names it and the stored payment reads it.
  const priced = symbol.split('@', 1)[0] as string
  // The person's limits are counted in the unit's decimals, so those of a unit the browser lists are the browser's.
  if ((listedDecimalsOf(priced) ?? decimals) !== decimals) return undefined
  let price: bigint | undefined
  const read = accepts.map((each) => {
    // Whatever else the way carries is the sheet's to read (`pay-offer.ts`), held here to text of a bounded length.
    const { asset, amount, ...ways } = record(each) ?? {}
    const { code, asset: paid } = record(asset) ?? {}
    if (!word(code) || paid !== symbol) return undefined
    // A payment by invoice is one of the coin the invoice is asked in, which is the one the door must name.
    const taken = invoicesFor({ code, asset: symbol })
    if (!codes.includes(taken?.coin ?? code) || typeof amount !== 'string' || !AMOUNT.test(amount)) return undefined
    if (!target(ways['to']) || Object.keys(ways).length > MAX_WAYS || !Object.values(ways).every(target)) return undefined
    const parsed = parseUnits(amount, decimals)
    if (!parsed.ok || parsed.units !== (price ??= parsed.units) || !invoicesAgree(taken, ways as Record<string, string>, parsed.units)) return undefined
    return { asset: { code, asset: symbol }, amount, ways: ways as { to: string } }
  })
  if (read.some((each) => each === undefined)) return undefined
  const rows = read as ReadonlyArray<NonNullable<(typeof read)[number]>>
  const value0 = rows[0] as NonNullable<(typeof read)[number]>
  return {
    offer: {
      amount: { value: value0.amount, unit: priced, decimals },
      accepts: rows.map(({ asset, ways }, index) => ({ ...ways, index, asset })),
      deadlineAt: deadlineAt as number
    },
    ask: { unit: { symbol: priced, decimals }, accepts: rows.map(({ asset, amount }) => ({ asset, amount, until: deadlineAt as number })) }
  }
}

/** `click` is the person's press as it stood when the page's request arrived, since the Crypto that orders the payment may take longer to answer than a click lasts; absent, the press is read now. */
export function createDoorPay (requests: Pick<PayRequests, 'beginInternal' | 'status'>): (origin: string, order: PlainValue, tools: CompatTools, by: OrderedBy, click?: TakenInput) => Promise<PlainValue> {
  return async (origin, order, tools, by, click) => {
    const read = orderOf(order, by.codes)
    if (read === undefined) {
      by.strike('ordered a payment that is not one price for what each way pays')
      click?.giveBack()
      throw fail('invalid', 'the order is not one the browser can pay')
    }
    const { id } = await requests.beginInternal({
      origin,
      sender: tools.caller.contents?.() ?? tools.caller.id,
      offer: { ...read.offer, amountBy: by.name },
      ask: read.ask,
      ...(click === undefined ? {} : { input: click }),
      stillOn: () => tools.caller.stillOn(origin),
      grant: tools.payGrant,
      abandoned: tools.abandoned
    })
    let since: 'asking' | 'paying' | undefined
    for (;;) {
      const answer = await requests.status({ origin, id, ...(since === undefined ? {} : { since }), abandoned: tools.abandoned })
      if (answer.status === 'paid') return (answer.receipt ?? null) as unknown as PlainValue
      if (answer.status === 'denied') throw fail('denied', 'the payment was not made')
      if ((answer.status !== 'asking' && answer.status !== 'paying') || tools.abandoned.aborted) throw fail('internal', 'the payment did not complete')
      since = answer.status
    }
  }
}

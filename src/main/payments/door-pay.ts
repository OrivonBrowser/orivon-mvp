// The `pay` step of a page door: an order an integration's `page` built, paid through the gate and the sheet a page's `orivon.pay` passes (`pay-request.ts`), for the origin of the
// page, so the site's right to ask, the person's click, one sheet per tab and the private-window notice are the same. It answers the receipt, and rejects with the code of what went
// wrong: `denied`, `limit`, `unavailable`, else `internal`. The order is the integration's and is held to its shape here; what it names is checked by the gate and the sheet.
import { fail } from '../../broker/errors.js'
import type { CompatTools } from '../../broker/transport/control-ctx.js'
import type { PaymentAsk } from '../../payments/types.js'
import type { PlainValue } from '../../wallet/crypto.js'
import type { PayOffer } from './pay-offer.js'
import type { PayRequests } from './pay-request.js'

const MAX_ACCEPTS = 8
const WORD = /^[A-Za-z0-9_@.+$-]{1,64}$/
const AMOUNT = /^\d{1,30}(?:\.\d{1,30})?$/
const MAX_TARGET = 4096
/** How many members of one way to be paid are carried to the sheet besides its asset and amount: the address and what stands for it. */
const MAX_WAYS = 4

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const word = (value: unknown): value is string => typeof value === 'string' && WORD.test(value)
const target = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_TARGET

/** The offer and the ask of an order, or undefined when it is not `{ unit, accepts, deadlineAt }`. */
export function orderOf (value: PlainValue): { readonly offer: PayOffer, readonly ask: PaymentAsk } | undefined {
  const order = record(value)
  const unit = record(order?.['unit'])
  const accepts = order?.['accepts']
  const deadlineAt = order?.['deadlineAt']
  if (order === undefined || unit === undefined || !word(unit['symbol']) || !Number.isSafeInteger(unit['decimals']) || (unit['decimals'] as number) < 0 || (unit['decimals'] as number) > 36) return undefined
  if (!Array.isArray(accepts) || accepts.length === 0 || accepts.length > MAX_ACCEPTS || !Number.isSafeInteger(deadlineAt)) return undefined
  const read = accepts.map((each) => {
    // Whatever else the way carries is the sheet's to read (`pay-offer.ts`), held here to text of a bounded length.
    const { asset, amount, ...ways } = record(each) ?? {}
    const { code, asset: symbol } = record(asset) ?? {}
    if (!word(code) || !word(symbol) || typeof amount !== 'string' || !AMOUNT.test(amount)) return undefined
    if (!target(ways['to']) || Object.keys(ways).length > MAX_WAYS || !Object.values(ways).every(target)) return undefined
    return { asset: { code, asset: symbol }, amount, ways: ways as { to: string } }
  })
  if (read.some((each) => each === undefined)) return undefined
  const rows = read as ReadonlyArray<NonNullable<(typeof read)[number]>>
  const value0 = rows[0] as NonNullable<(typeof read)[number]>
  const decimals = unit['decimals'] as number
  return {
    offer: {
      amount: { value: value0.amount, unit: unit['symbol'], decimals },
      accepts: rows.map(({ asset, ways }, index) => ({ ...ways, index, asset })),
      deadlineAt: deadlineAt as number
    },
    ask: { unit: { symbol: unit['symbol'], decimals }, accepts: rows.map(({ asset, amount }) => ({ asset, amount, until: deadlineAt as number })) }
  }
}

export function createDoorPay (requests: Pick<PayRequests, 'beginInternal' | 'status'>): (origin: string, order: PlainValue, tools: CompatTools) => Promise<PlainValue> {
  return async (origin, order, tools) => {
    const read = orderOf(order)
    if (read === undefined) throw fail('invalid', 'the order is not one the browser can pay')
    const { id } = await requests.beginInternal({
      origin,
      sender: tools.caller.contents?.() ?? tools.caller.id,
      offer: read.offer,
      ask: read.ask,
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

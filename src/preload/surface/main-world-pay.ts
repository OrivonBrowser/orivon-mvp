// `orivon.pay`: the copy of a page's request that crosses the bridge, and the handle of a payment the browser accepted for
// asking. SERIALISED into the main world: it takes what it needs from the shared slot (./main-world-errors.ts makes it).

import type { PaymentRequest } from '../../contracts/index.js'
import type { MainWorldPayBridge, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfacePay (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { toOrivonError, callRevived, pageClosed, guarded } = builders
  const { field, setItem, setField, isArray, freeze } = builders.values

  // `orivon.pay` (README.md's Design notes): the request is copied from own data properties only, each once, so no getter or toString runs and
  // only plain strings and the two lists cross (a Proxy's descriptor trap may run, and what it returns is what is copied); the receipt is read back field by field, as a code handle is. The count mirrors `PAY_LIMITS.accepts`.
  const MAX_PAY_ACCEPTS = 8
  const isSafeIntegerOwn = Number.isSafeInteger
  function payText (value: unknown, what: string, optional = false): string | undefined {
    if (value === undefined && optional) return undefined
    if (typeof value !== 'string') throw toOrivonError('invalid', { message: `orivon.pay: ${what} must be a string` })
    return value
  }
  function payRequestCopy (request: unknown): PaymentRequest {
    const amount = field(request, 'amount')
    const accepts = field(request, 'accepts')
    const length = isArray(accepts) ? field(accepts, 'length') as number : -1
    if (typeof amount !== 'object' || amount === null || !(length >= 1 && length <= MAX_PAY_ACCEPTS)) throw toOrivonError('invalid', { message: `orivon.pay: a request needs an amount and 1 to ${MAX_PAY_ACCEPTS} ways to be paid` })
    const price = {}
    setField(price, 'value', payText(field(amount, 'value'), 'amount.value'))
    setField(price, 'unit', payText(field(amount, 'unit'), 'amount.unit'))
    const list: unknown[] = []
    for (let i = 0; i < length; i++) {
      const entry = field(accepts, i)
      const accept = {}
      for (const key of ['code', 'to']) setField(accept, key, payText(field(entry, key), `accepts[${i}].${key}`))
      for (const key of ['asset', 'chain', 'lightning']) {
        const optional = payText(field(entry, key), `accepts[${i}].${key}`, true)
        if (optional !== undefined) setField(accept, key, optional)
      }
      setItem(list, i, accept)
    }
    const copy = {}
    setField(copy, 'amount', price)
    setField(copy, 'accepts', list)
    for (const key of ['reference', 'deadline']) {
      const optional = payText(field(request, key), key, true)
      if (optional !== undefined) setField(copy, key, optional)
    }
    return copy as PaymentRequest
  }
  function payReceipt (value: unknown): object {
    const accepted = field(value, 'accepted')
    const txid = field(value, 'txid')
    const preimage = field(value, 'preimage')
    if (typeof accepted !== 'number' || !isSafeIntegerOwn(accepted) || (typeof txid !== 'string' && typeof preimage !== 'string')) throw toOrivonError('internal', { message: 'orivon.pay: the receipt could not be read' })
    const receipt = {}
    setField(receipt, 'accepted', accepted)
    if (typeof txid === 'string') setField(receipt, 'txid', txid)
    else setField(receipt, 'preimage', preimage)
    return freeze(receipt)
  }
  /** The handle of a payment the browser accepted for asking. `done` settles with the receipt or the one rejection of its end; neither it nor `closed` can raise an unhandled rejection. */
  function buildPayment (p: MainWorldPayBridge): object {
    const done = (async () => payReceipt(await callRevived(p.done)))()
    done.catch(() => {})
    return freeze({
      id: p.id,
      status: guarded(async () => await callRevived(p.status())),
      done,
      closed: pageClosed(p.closed),
      close: guarded(async () => { await callRevived(p.close()) })
    })
  }

  builders.payRequestCopy = payRequestCopy
  builders.buildPayment = buildPayment
}

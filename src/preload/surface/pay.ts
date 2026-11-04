// `orivon.pay`'s bridge closures, in the isolated world: one `pay.request` round trip, then a watch on the payment built from `pay.status`
// long polls, the way ./web.ts watches a context. The page-facing handle is built from this in the main world (./main-world-socket.ts).
//
// The click is read HERE, in the isolated world, before any message is sent: the page owns the main world's `Navigator.prototype` and can
// make `userActivation.isActive` read true there, but the isolated world has its own. This check only stops a call that has no click from
// reaching the browser at all; the authority is main's own record of the input it saw on the tab (src/main/payments/pay-request.ts).

import type { PaymentReceipt, PaymentRequest, PaymentStatus } from '../../contracts/index.js'
import { toOrivonError } from '../orivon-error.js'
import { call, TIMEOUT_MS } from './control-call.js'
import type { MainWorldPayBridge } from './main-world-bridges.js'

/** After a refusal for calling too often, the wait before the poll asks again. */
const RETRY_AFTER_LIMIT_MS = 1_000
/** The one message of an unpaid end and the one of a payment that did not complete: neither says why, by design (contracts/pay.ts). */
const DENIED_MESSAGE = 'orivon.pay: the payment was not made'
const UNREACHABLE_MESSAGE = 'orivon.pay: the payment did not complete'

const STATUSES: readonly string[] = ['asking', 'paying', 'paid', 'denied', 'failed']

interface StatusAnswer { readonly status: PaymentStatus, readonly receipt?: PaymentReceipt }

function readAnswer (answer: unknown): StatusAnswer {
  const status = (answer as { status?: unknown } | null)?.status
  if (typeof status !== 'string' || !STATUSES.includes(status)) throw toOrivonError('internal', { message: 'orivon.pay: the browser answered with a status it does not define' })
  const receipt = (answer as { receipt?: PaymentReceipt }).receipt
  return receipt === undefined ? { status: status as PaymentStatus } : { status: status as PaymentStatus, receipt }
}

async function readStatus (id: string, since?: PaymentStatus): Promise<StatusAnswer> {
  return readAnswer(await call('pay.status', since === undefined ? { id } : { id, since }, TIMEOUT_MS.payStatus))
}

/**
 * Follows a payment until it ends, and settles `done` as the end says: the receipt, `denied` with the one message, or `unreachable` with
 * the other. Each iteration waits for a change from the status last read; a local `timeout` or a quiet answer only means ask again.
 */
async function follow (id: string, ended: () => void): Promise<PaymentReceipt> {
  let since: PaymentStatus | undefined
  try {
    for (;;) {
      let answer: StatusAnswer
      try {
        answer = await readStatus(id, since)
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code
        if (code === 'timeout') continue
        if (code === 'limit') {
          await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_LIMIT_MS))
          continue
        }
        throw error
      }
      if (answer.status === 'paid') {
        if (answer.receipt === undefined) throw toOrivonError('unreachable', { message: UNREACHABLE_MESSAGE })
        return answer.receipt
      }
      if (answer.status === 'denied') throw toOrivonError('denied', { message: DENIED_MESSAGE })
      if (answer.status === 'failed') throw toOrivonError('unreachable', { message: UNREACHABLE_MESSAGE })
      since = answer.status
    }
  } finally {
    ended()
  }
}

/**
 * The one `pay.request` closure handed into the main world. `checkActivation` is false only for the hidden host of an app's child
 * process, which has no click to read and is answered `unavailable` by main for being no tab.
 */
export async function payRequestBridge (request: PaymentRequest, checkActivation = true): Promise<MainWorldPayBridge> {
  if (checkActivation && navigator.userActivation?.isActive !== true) {
    throw toOrivonError('denied', { message: 'orivon.pay needs a click or key press in the page' })
  }
  const { id } = await call<{ id: string }>('pay.request', { request }, TIMEOUT_MS.payAsk)
  let release = (): void => {}
  const closed = new Promise<void>((resolve) => { release = resolve })
  // The watch starts now, so `closed` settles when the payment ends even if the page never reads `done`, and `done` settles after `close()` as before.
  const done = follow(id, release)
  done.catch(() => {})
  return {
    id,
    status: async () => (await readStatus(id)).status,
    done,
    closed,
    close: async () => { release() }
  }
}

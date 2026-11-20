// pay.request / pay.status, split out of ../ipc.ts's dispatch() switch -- see ./id.ts's header for the seam this and its siblings share.
// The rules these two enforce are in ../README.md section `pay.request` and `pay.status`.

import type { Broker } from '../../broker-contracts.js'
import { fail } from '../../errors.js'
import { isSecurePageOrigin } from '../../policy/origin.js'
import type { CodeGrantCaller, UseCtx } from '../../use-contracts.js'
import type { ControlMethod } from '../ipc-validation.js'
import type { PayCtx, PayGrant } from '../pay-host.js'
import { isPayRequestParams, isPayStatusParams } from '../pay-validation.js'
import type { ControlEvent } from '../relay/port-transport.js'
import { senderCaller } from '../sender-caller.js'
import { askForCodes } from './use.js'

/** The `pay.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type PayControlMethod = Extract<ControlMethod, `pay.${string}`>

/** The code whose `request` group is the right to ask for a payment. */
export const PAY_CODE = 'PAY_0_1'
const PAY_GROUP = 'request'
const PAY_FUNCTION = 'request'

/**
 * The site's right to ask for payments, held: asked of the person once per site through the same question `orivon.use` draws (so the
 * first call from a site with no answer on record asks before any sheet opens), then checked as a call of the module's one function
 * is, so a refusal, a declined visit and a group taken back all read `denied`. The slot it takes is released by the holder.
 */
export async function acquirePayGrant (broker: Broker, origin: string, ctx: UseCtx | undefined, frame: object | null, caller: CodeGrantCaller, abandoned: AbortSignal): Promise<PayGrant> {
  await askForCodes(broker, origin, { codes: [PAY_CODE], groups: [PAY_GROUP] }, ctx, frame, caller, abandoned)
  const authorization = broker.use.authorize(origin, PAY_CODE, PAY_FUNCTION, [])
  return { signal: authorization.signal, release: authorization.release, standardOff: () => broker.use.standardOff(PAY_CODE) }
}

export async function dispatchPay (
  broker: Broker,
  origin: string,
  method: PayControlMethod,
  payload: unknown,
  ctx: (PayCtx & UseCtx) | undefined,
  event: ControlEvent,
  abandoned: AbortSignal,
  windowForSender?: (sender: unknown) => unknown
): Promise<unknown> {
  const host = ctx?.payHost
  switch (method) {
    case 'pay.request': {
      if (!isPayRequestParams(payload)) throw fail('invalid', 'pay.request requires { request: { amount: { value, unit }, accepts: [...] } }')
      if (host === undefined) throw fail('unavailable', 'this browser cannot take a payment right now')
      // Before any question: a page anyone on the network can rewrite could ask for a payment to an address of its own.
      if (!isSecurePageOrigin(origin)) throw fail('unavailable', 'payments are asked for from a secure page')
      // Built once, from the sending WebContents: the sheet is drawn on this tab, and nothing is shown for a page that has left.
      const caller = senderCaller(event, windowForSender)
      return await host.begin({
        origin,
        request: payload.request,
        sender: event.sender,
        stillOn: () => caller.stillOn(origin),
        grant: async () => await acquirePayGrant(broker, origin, ctx, event.senderFrame, caller, abandoned),
        abandoned
      })
    }
    case 'pay.status': {
      if (!isPayStatusParams(payload)) throw fail('invalid', 'pay.status requires { id: string, since?: string }')
      if (host === undefined) throw fail('unavailable', 'this browser cannot take a payment right now')
      return await host.status({ origin, id: payload.id, ...(payload.since === undefined ? {} : { since: payload.since }), abandoned })
    }
    default: {
      // Exhaustiveness check, same reasoning and shape as ./id.ts's own.
      const unrouted: never = method
      throw fail('internal', `unrouted pay control method: ${unrouted as string}`)
    }
  }
}

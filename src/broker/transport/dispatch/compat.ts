// compat.* -- the requests of a wallet compatibility shim (`window.ethereum`, the Bitcoin provider of sats-connect, `window.nostr`), split out of ../ipc.ts's dispatch() switch like ./use.ts.
// A shim has no authority of its own: its handler (main's, `ctx.compat`) acts as the page's origin through the same questions and
// calls `orivon.use` makes, so a grant, a decline and a deadline mean here what they mean there. The rules are in ../README.md section Design notes.

import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { ControlCtx } from '../control-ctx.js'
import type { CompatEvent, CompatReply } from '../compat-validation.js'
import { isCompatRequest, isWeblnRequest, MAX_BITCOIN_PARAMS_BYTES } from '../compat-validation.js'
import type { ControlMethod } from '../ipc-validation.js'
import type { ControlEvent } from '../relay/port-transport.js'
import { toolsFor } from './page-tools.js'

/** The `compat.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type CompatControlMethod = Extract<ControlMethod, `compat.${string}`>

export async function dispatchCompat (
  broker: Broker,
  origin: string,
  method: CompatControlMethod,
  payload: unknown,
  ctx: ControlCtx | undefined,
  event: ControlEvent,
  abandoned: AbortSignal,
  windowForSender?: (sender: unknown) => unknown
): Promise<CompatReply | readonly CompatEvent[] | null> {
  switch (method) {
    case 'compat.ethereum': {
      if (!isCompatRequest(payload)) throw fail('invalid', 'compat.ethereum requires { method: string, params?: object | array }')
      const handler = ctx?.compat?.ethereum
      if (handler === undefined) throw fail('unavailable', 'this browser has no Ethereum provider to offer')
      return await handler(origin, payload, toolsFor(broker, origin, ctx, event, abandoned, windowForSender))
    }
    case 'compat.webln': {
      if (!isWeblnRequest(payload)) throw fail('invalid', 'compat.webln requires { method: \'sendPayment\', params: { invoice } } or { method: \'status\', params: { id, since? } }')
      const handler = ctx?.compat?.webln
      if (handler === undefined) throw fail('unavailable', 'this browser has no WebLN provider to offer')
      return await handler(origin, payload, toolsFor(broker, origin, ctx, event, abandoned, windowForSender))
    }
    case 'compat.bitcoin': {
      if (!isCompatRequest(payload, MAX_BITCOIN_PARAMS_BYTES)) throw fail('invalid', 'compat.bitcoin requires { method: string, params?: object | array }')
      const handler = ctx?.compat?.bitcoin
      if (handler === undefined) throw fail('unavailable', 'this browser has no Bitcoin provider to offer')
      return await handler(origin, payload, toolsFor(broker, origin, ctx, event, abandoned, windowForSender))
    }
    // Main ends the wait by its own clock, never by `timeoutMs`; the shim answers null for "none yet", as `app.nextOpenUrl` does.
    case 'compat.awaitEvent': {
      if (payload !== undefined) throw fail('invalid', 'compat.awaitEvent takes no payload')
      const waiter = ctx?.compat?.ethereumEvents
      if (waiter === undefined) throw fail('unavailable', 'this browser has no Ethereum provider to offer')
      return await waiter(origin, { frame: event.senderFrame }, toolsFor(broker, origin, ctx, event, abandoned, windowForSender))
    }
    case 'compat.nostr': {
      if (!isCompatRequest(payload)) throw fail('invalid', 'compat.nostr requires { method: string, params?: object | array }')
      const handler = ctx?.compat?.nostr
      if (handler === undefined) throw fail('unavailable', 'this browser has no Nostr provider to offer')
      return await handler(origin, payload, toolsFor(broker, origin, ctx, event, abandoned, windowForSender))
    }
    default: {
      // Exhaustiveness check, same reasoning and shape as ./id.ts's own.
      const unrouted: never = method
      throw fail('internal', `unrouted compat control method: ${unrouted as string}`)
    }
  }
}

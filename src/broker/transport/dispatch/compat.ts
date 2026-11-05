// compat.* -- the requests of a wallet compatibility shim (`window.ethereum`, the Bitcoin provider of sats-connect, `window.nostr`), split out of ../ipc.ts's dispatch() switch like ./use.ts.
// A shim has no authority of its own: its handler (main's, `ctx.compat`) acts as the page's origin through the same questions and
// calls `orivon.use` makes, so a grant, a decline and a deadline mean here what they mean there. The rules are in ../README.md section Design notes.

import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { ControlCtx, CompatTools } from '../control-ctx.js'
import type { CompatEvent, CompatReply } from '../compat-validation.js'
import { isCompatRequest, isWeblnRequest, MAX_BITCOIN_PARAMS_BYTES } from '../compat-validation.js'
import type { ControlMethod } from '../ipc-validation.js'
import type { ControlEvent } from '../relay/port-transport.js'
import { senderCaller } from '../sender-caller.js'
import { acquirePayGrant } from './pay.js'
import { askHeldAgain, call, openQuestion, request } from './use.js'

/**
 * How long a shim's question may stay open. `TIMEOUT_MS.compat` (the page's budget, in the preload) covers this plus a signature and a
 * broadcast, and for `window.nostr` twice this plus a signature (a request that joined an open question asks its own after it), so a
 * slow answer cannot eat into the time those need: the question is cut here, and nothing is signed after it.
 */
export const COMPAT_ASK_MS = 130_000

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

/** The handler's reach: the origin's own question and calls, and nothing else. Built from the sending frame, never from the payload. */
function toolsFor (broker: Broker, origin: string, ctx: ControlCtx | undefined, event: ControlEvent, abandoned: AbortSignal, windowForSender?: (sender: unknown) => unknown): CompatTools {
  const caller = senderCaller(event, windowForSender)
  const rows = (): Set<string> => new Set(broker.use.granted(origin).map((grant) => `${grant.code}\n${grant.group}`))
  // What this dispatch's own question allowed is not asked about again at once: the person saw it in this tab a moment ago.
  const justGranted: Array<{ code: string, groups: string[] }> = []
  return {
    abandoned,
    caller,
    holds: (code, group) => broker.use.granted(origin).some((grant) => grant.code === code && grant.group === group),
    ask: async (codes, groups) => {
      const overran = AbortSignal.timeout(COMPAT_ASK_MS)
      const before = rows()
      try {
        await request(broker, origin, { codes, groups }, ctx, event.senderFrame, caller, AbortSignal.any([abandoned, overran]))
        for (const grant of broker.use.granted(origin)) {
          // Only what this question asked for: another tab of the site may grant a group while it is open.
          if (before.has(`${grant.code}\n${grant.group}`) || !codes.includes(grant.code) || !groups.includes(grant.group)) continue
          const row = justGranted.find((entry) => entry.code === grant.code)
          if (row === undefined) justGranted.push({ code: grant.code, groups: [grant.group] })
          else row.groups.push(grant.group)
        }
      } catch (error) {
        // A question nobody answered in time is a decline to the page, never a failure of the browser it could retry into a second sheet.
        if (overran.aborted && !abandoned.aborted) throw fail('denied', 'the question was not answered in time')
        throw error
      }
    },
    holdQuestion: () => openQuestion(event.senderFrame, broker.use.plan(origin, [], undefined).origin),
    // A notice is a question that was never put: it ends when a question would (the clock or the page), and the person's closing it is a Not now.
    noticeSignal: () => AbortSignal.any([abandoned, AbortSignal.timeout(COMPAT_ASK_MS)]),
    declined: (codes, groups) => {
      const plan = broker.use.plan(origin, codes, groups)
      return !plan.unasked && plan.codes.some((row) => row.declined)
    },
    decline: (codes, groups) => {
      if (!caller.stillOn(origin)) return
      broker.use.grant(origin, broker.use.plan(origin, codes, groups), { decision: 'not-now', groups: [] })
    },
    // A grant already held is asked about again at its use when this page came over plain HTTP: the question `orivon.use` asks for the same grant.
    call: async (code, fn, args) => {
      await askHeldAgain(broker, broker.use.plan(origin, [], undefined).origin, origin, { codes: [code] }, ctx, event.senderFrame, caller, abandoned, justGranted)
      return await call(broker, origin, { code, fn, args }, ctx, abandoned, undefined, caller, event.sender.id)
    },
    revoke: (code, group) => broker.use.revoke(origin, code, group),
    payGrant: async () => await acquirePayGrant(broker, origin, ctx, event.senderFrame, caller, abandoned)
  }
}

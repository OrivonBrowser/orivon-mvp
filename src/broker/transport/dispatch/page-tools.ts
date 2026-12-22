// What a shim's handler and a page door are handed to act as their page: the origin's own question and calls, and nothing else (`../control-ctx.ts`, `CompatTools`).

import type { Broker } from '../../broker-contracts.js'
import type { ControlCtx, CompatTools } from '../control-ctx.js'
import type { ControlEvent } from '../relay/port-transport.js'
import { senderCaller } from '../sender-caller.js'
import { acquirePayGrant } from './pay.js'
import { askHeldAgain, call, openQuestion, request } from './use.js'

/** The handler's reach: the origin's own question and calls, and nothing else. Built from the sending frame, never from the payload. */
export function toolsFor (broker: Broker, origin: string, ctx: ControlCtx | undefined, event: ControlEvent, abandoned: AbortSignal, windowForSender?: (sender: unknown) => unknown): CompatTools {
  const caller = senderCaller(event, windowForSender)
  const rows = (): Set<string> => new Set(broker.use.granted(origin).map((grant) => `${grant.code}\n${grant.group}`))
  // What this dispatch's own question allowed is not asked about again at once: the person saw it in this tab a moment ago.
  const justGranted: Array<{ code: string, groups: string[] }> = []
  return {
    abandoned,
    caller,
    holds: (code, group) => broker.use.granted(origin).some((grant) => grant.code === code && grant.group === group),
    // The question waits for the person: it ends when they answer it or the page leaves, and no clock of the browser's cuts it.
    ask: async (codes, groups) => {
      const before = rows()
      await request(broker, origin, { codes, groups }, ctx, event.senderFrame, caller, abandoned)
      for (const grant of broker.use.granted(origin)) {
        // Only what this question asked for: another tab of the site may grant a group while it is open.
        if (before.has(`${grant.code}\n${grant.group}`) || !codes.includes(grant.code) || !groups.includes(grant.group)) continue
        const row = justGranted.find((entry) => entry.code === grant.code)
        if (row === undefined) justGranted.push({ code: grant.code, groups: [grant.group] })
        else row.groups.push(grant.group)
      }
    },
    holdQuestion: () => openQuestion(event.senderFrame, broker.use.plan(origin, [], undefined).origin),
    // A notice is a question that was never put: it ends when a question would (the page leaving), and the person's closing it is a Not now.
    noticeSignal: () => abandoned,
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

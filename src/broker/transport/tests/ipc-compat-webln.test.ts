// compat.webln over the control channel: the shape (and the longest invoice) checked before anything runs, the handler reached only through
// main's context, and the right to ask for payments held through the same question `pay.request` draws. The mapping to a payment is main's
// (src/main/payments/compat-webln.ts).

import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { handleControlRequest } from '../ipc.js'
import type { ControlCtx, WeblnHandler } from '../control-ctx.js'
import { APP, OTHER, envelope, fakePortPair, fakeTransport, frameFor, NO_FRAME, stubBroker } from './ipc.test-helpers.js'

function world () {
  const ledger = new CodeGrantLedger({ now: Date.now })
  const real = createUseCapability({ ledger, standards: createStandardRegistry(OFFICIAL_MODULES), now: Date.now, canonical: (origin) => origin })
  return { ledger, real, broker: stubBroker([], { use: real }), transport: fakeTransport(fakePortPair().pair) }
}

const webln = (payload: unknown) => envelope('compat.webln', payload, 5_000)
const send = (invoice: unknown) => ({ method: 'sendPayment', params: { invoice } })
const ctxWith = (handler?: WeblnHandler, rest: Partial<ControlCtx> = {}): ControlCtx => ({ requestGrant: undefined, ...rest, ...(handler === undefined ? {} : { compat: { webln: handler } }) })

describe('compat.webln shape', () => {
  it('refuses a payload that is neither a payment to send nor a status to read, before any handler runs', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith(async () => { ran += 1; return { ok: true, result: null } })
    const bad: unknown[] = [undefined, null, 'sendPayment', [], {}, { method: 'sendPayment' }, { method: 'sendPayment', params: null }, { method: 'sendPayment', params: {} }, send(''), send(7), send('x'.repeat(4097)),
      { method: 'sendPayment', params: { invoice: 'lnbc1', origin: 'https://evil.example' } }, { method: 'sendPayment', params: { invoice: 'lnbc1' }, origin: 'https://evil.example' },
      { method: 'getInfo', params: {} }, { method: 'status', params: {} }, { method: 'status', params: { id: '' } }, { method: 'status', params: { id: 'x'.repeat(129) } },
      { method: 'status', params: { id: 'pay_1', since: 'paid' } }, { method: 'status', params: { id: 'pay_1', extra: 1 } }]
    for (const payload of bad) {
      expect(await handleControlRequest(w.broker, frameFor(APP), webln(payload), w.transport, undefined, ctx), JSON.stringify(payload)?.slice(0, 60)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(ran).toBe(0)
  })

  it('takes the longest invoice main reads, and the status of a payment with or without the one last read', async () => {
    const w = world()
    const seen: unknown[] = []
    const ctx = ctxWith(async (_origin, request) => { seen.push(request); return { ok: true, result: null } })
    for (const payload of [send('x'.repeat(4096)), { method: 'status', params: { id: 'pay_1' } }, { method: 'status', params: { id: 'pay_1', since: 'asking' } }, { method: 'status', params: { id: 'pay_1', since: 'paying' } }]) {
      expect(await handleControlRequest(w.broker, frameFor(APP), webln(payload), w.transport, undefined, ctx)).toMatchObject({ ok: true })
    }
    expect(seen).toHaveLength(4)
  })

  it('answers unavailable when main has installed no WebLN provider', async () => {
    const w = world()
    expect(await handleControlRequest(w.broker, frameFor(APP), webln(send('lnbc1')), w.transport, undefined, ctxWith())).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await handleControlRequest(w.broker, frameFor(APP), webln(send('lnbc1')), w.transport, undefined, undefined)).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('refuses a frame with no authenticated origin, and a document not attributed to its origin, before the handler', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith(async () => { ran += 1; return { ok: true, result: null } })
    expect(await handleControlRequest(w.broker, NO_FRAME, webln(send('lnbc1')), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'denied' })
    expect(await handleControlRequest(w.broker, frameFor(APP), webln(send('lnbc1')), w.transport, undefined, ctx, undefined, () => false)).toMatchObject({ ok: false, code: 'denied' })
    expect(ran).toBe(0)
  })
})

describe('the handler\'s reach', () => {
  it('is handed the origin of the sending frame, and answers its reply as the result', async () => {
    const w = world()
    const seen: Array<{ origin: string, request: unknown }> = []
    const ctx = ctxWith(async (origin, request) => { seen.push({ origin, request }); return { ok: false, code: -32000, message: 'The payment was not made.' } })
    const response = await handleControlRequest(w.broker, frameFor(OTHER), webln(send('lnbc1')), w.transport, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: true, result: { ok: false, code: -32000, message: 'The payment was not made.' } })
    expect(seen).toEqual([{ origin: OTHER, request: send('lnbc1') }])
  })

  it('takes the right to ask for payments through the question pay.request draws, once per site, and reads a refusal as denied', async () => {
    const w = world()
    const asked: Array<{ origin: string, codes: string[], groups: Record<string, string[]> }> = []
    const answer: { current: CodeGrantAnswer } = { current: { decision: 'remembered', groups: [{ code: 'PAY_0_1', groups: ['request'] }] } }
    const ctx = ctxWith(async (_origin, _request, tools) => {
      try {
        const grant = await tools.payGrant()
        grant.release()
        return { ok: true, result: 'held' }
      } catch (error) {
        return { ok: false, code: -32000, message: (error as { code?: string }).code ?? 'unknown' }
      }
    }, {
      askCodeGrant: async (origin, plan) => {
        asked.push({ origin, codes: plan.codes.map((row) => row.code), groups: Object.fromEntries(plan.codes.map((row) => [row.code, row.groups.map((group) => group.id)])) })
        return answer.current
      }
    })
    expect(await handleControlRequest(w.broker, frameFor(APP), webln(send('lnbc1')), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: { ok: true, result: 'held' } })
    expect(await handleControlRequest(w.broker, frameFor(APP), webln(send('lnbc1')), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: { ok: true, result: 'held' } })
    expect(asked).toEqual([{ origin: APP, codes: ['PAY_0_1'], groups: { PAY_0_1: ['request'] } }])
    answer.current = { decision: 'not-now', groups: [] }
    expect(await handleControlRequest(w.broker, frameFor(OTHER), webln(send('lnbc1')), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: { ok: false, message: 'denied' } })
  })
})

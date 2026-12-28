// pay.request and pay.status over the control channel: the shape checked before anything is asked, the origin and the sender the browser's
// and never the payload's, the site's right to ask drawn through the same question as `orivon.use` and checked as a call, and every refusal of
// that right reading `denied`. What main does with a request (the gate, the sheet, the records) is src/main/payments/tests/'s.

import { describe, expect, it, vi } from 'vitest'
import { PAY_LIMITS } from '../../../contracts/index.js'
import type { PaymentRequest } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer, CodeGrantPlan, StandardSwitch, UseCtx } from '../../use-contracts.js'
import { handleControlRequest } from '../ipc.js'
import type { ControlCtx } from '../control-ctx.js'
import type { PayBegin, PayHost, PayStatusCall } from '../pay-host.js'
import { fail } from '../../errors.js'
import { APP, OTHER, envelope, frameFor, stubBroker } from './ipc.test-helpers.js'
import type { BrokerCall } from './ipc.test-helpers.js'

const ETH_TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const REQUEST: PaymentRequest = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }] }
const allow = (decision: CodeGrantAnswer['decision'] = 'remembered'): CodeGrantAnswer => ({ decision, groups: decision === 'not-now' ? [] : [{ code: 'PAY_0_1', groups: ['request'] }] })

function world (ask: UseCtx['askCodeGrant'] = async () => allow(), standardSwitch?: StandardSwitch) {
  const calls: BrokerCall[] = []
  const ledger = new CodeGrantLedger({ now: Date.now })
  const registry = createStandardRegistry([...OFFICIAL_MODULES])
  const real = createUseCapability({ ledger, standards: registry, now: Date.now, canonical: (origin) => origin, ...(standardSwitch === undefined ? {} : { standardSwitch }) })
  const broker = stubBroker(calls, { use: real })
  const begun: PayBegin[] = []
  const polled: PayStatusCall[] = []
  const host: PayHost = {
    begin: async (call) => { begun.push(call); return { id: 'pay_1' } },
    status: async (call) => { polled.push(call); return { status: 'asking' } }
  }
  const ctx: ControlCtx = { requestGrant: undefined, payHost: host, askCodeGrant: ask }
  const send = async (method: string, payload: unknown, frame = frameFor(APP), withCtx: ControlCtx | null = ctx) =>
    await handleControlRequest(broker, frame, envelope(method, payload, 5_000), undefined, undefined, withCtx ?? undefined)
  return { calls, ledger, real, broker, begun, polled, host, ctx, send }
}

describe('pay.request', () => {
  it('hands the host the origin the browser derived, the sender it saw and the validated request, and answers its id', async () => {
    const w = world()
    const frame = frameFor(APP)
    const response = await w.send('pay.request', { request: REQUEST }, frame)

    expect(response).toEqual({ id: 'req-1', ok: true, result: { id: 'pay_1' } })
    expect(w.begun).toHaveLength(1)
    expect(w.begun[0]).toMatchObject({ origin: APP, request: REQUEST, sender: frame.sender })
    expect(w.begun[0]?.abandoned).toBeInstanceOf(AbortSignal)
    expect(w.calls).toEqual([])
  })

  it('refuses a payload that names an origin, a tab or anything beyond the request, before the host hears of it', async () => {
    const w = world()
    const bad: unknown[] = [
      null, 'x', [], {}, { request: null }, { request: [] },
      { request: REQUEST, origin: OTHER }, { request: REQUEST, tab: 1 }, { request: REQUEST, sender: {} },
      { request: { ...REQUEST, origin: OTHER } },
      { request: { ...REQUEST, extra: 1 } },
      { request: { amount: REQUEST.amount } },
      { request: { accepts: REQUEST.accepts } },
      { request: { ...REQUEST, accepts: [] } },
      { request: { ...REQUEST, accepts: new Array(1) } },
      { request: { ...REQUEST, accepts: Array.from({ length: PAY_LIMITS.accepts + 1 }, () => REQUEST.accepts[0]) } },
      { request: { ...REQUEST, amount: { value: 25, unit: 'USD' } } },
      { request: { ...REQUEST, amount: { value: '25', unit: 'USD', extra: 1 } } },
      { request: { ...REQUEST, accepts: [{ code: 'ETH_0_1' }] } },
      { request: { ...REQUEST, accepts: [{ ...REQUEST.accepts[0], network: 'x' }] } },
      { request: { ...REQUEST, accepts: [{ ...REQUEST.accepts[0], to: 'x'.repeat(129) }] } },
      { request: { ...REQUEST, accepts: [{ ...REQUEST.accepts[0], lightning: 'l'.repeat(4097) }] } },
      { request: { ...REQUEST, reference: 'r'.repeat(401) } },
      { request: { ...REQUEST, reference: 5 } },
      { request: { ...REQUEST, deadline: 'd'.repeat(41) } },
      { request: { amount: { value: '1'.repeat(65), unit: 'USD' }, accepts: REQUEST.accepts } }
    ]
    for (const payload of bad) {
      expect(await w.send('pay.request', payload), JSON.stringify(payload)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(w.begun).toEqual([])
  })

  it('accepts the largest request the contract allows', async () => {
    const w = world()
    const accept = { code: 'ETH_0_1', asset: 'USDC', to: ETH_TO, chain: 'mainnet', lightning: 'l'.repeat(4096) }
    const request: PaymentRequest = { amount: { value: '1'.repeat(64), unit: 'U'.repeat(16) }, accepts: Array.from({ length: PAY_LIMITS.accepts }, () => accept), reference: 'r'.repeat(400), deadline: 'd'.repeat(40) }
    expect(await w.send('pay.request', { request })).toMatchObject({ ok: true })
  })

  it('is unavailable from a page that is not secure, with nothing asked and the host never told: anyone on the way to a plain-http page could write its script', async () => {
    const w = world()
    for (const origin of ['http://shop.example', 'http://shop.example:8080', 'http://192.168.1.5', 'http://0.0.0.0:3000']) {
      expect(await w.send('pay.request', { request: REQUEST }, frameFor(origin)), origin).toMatchObject({ ok: false, code: 'unavailable' })
    }
    expect(w.begun).toEqual([])
    expect(w.calls).toEqual([])
  })

  it('goes on from an https page and from a page on this computer, which no one on the network can rewrite', async () => {
    const w = world()
    for (const origin of ['https://shop.example', 'http://127.0.0.1:3000', 'http://localhost:3000', 'http://[::1]:3000']) {
      expect(await w.send('pay.request', { request: REQUEST }, frameFor(origin)), origin).toMatchObject({ ok: true })
    }
    expect(w.begun.map((call) => call.origin)).toEqual(['https://shop.example', 'http://127.0.0.1:3000', 'http://localhost:3000', 'http://[::1]:3000'])
  })

  it('is unavailable where no host takes payments, and says nothing else', async () => {
    const w = world()
    const { payHost: _, ...without } = w.ctx
    expect(await w.send('pay.request', { request: REQUEST }, frameFor(APP), without)).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await w.send('pay.request', { request: REQUEST }, frameFor(APP), null)).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('crosses a host refusal with its own code and nothing from the request', async () => {
    const w = world()
    const refuse = Object.assign(new Error('this tab already has a payment on screen'), { code: 'limit' })
    w.host.begin = async () => { throw refuse }
    expect(await w.send('pay.request', { request: REQUEST })).toMatchObject({ ok: false, code: 'limit' })
  })
})

describe('the site\'s right to ask, drawn by the grant the host calls', () => {
  it('asks the person once, for PAY_0_1 and its request group, and holds the right until the host releases it', async () => {
    const plans: CodeGrantPlan[] = []
    const w = world(async (_origin, plan) => { plans.push(plan); return allow() })
    await w.send('pay.request', { request: REQUEST })
    expect(plans).toHaveLength(0)

    const grant = await w.begun[0]?.grant()
    expect(plans).toHaveLength(1)
    expect(plans[0]?.codes.map((code) => code.code)).toEqual(['PAY_0_1'])
    expect(plans[0]?.codes[0]?.groups.map((group) => group.id)).toEqual(['request'])
    expect(plans[0]?.codes[0]?.groups[0]).toMatchObject({ words: 'Ask you for payments', section: 'payments' })
    expect(grant?.signal.aborted).toBe(false)
    grant?.release()
    grant?.release()
  })

  it('does not ask again once the site holds the right, however many payments follow', async () => {
    const ask = vi.fn(async () => allow())
    const w = world(ask)
    await w.send('pay.request', { request: REQUEST })
    await w.send('pay.request', { request: REQUEST })
    for (const call of w.begun) (await call.grant()).release()
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('reads denied, with no platform code, when the person says Not now, and again for the rest of the visit without a second question', async () => {
    const ask = vi.fn(async () => allow('not-now'))
    const w = world(ask)
    await w.send('pay.request', { request: REQUEST })
    await expect(w.begun[0]?.grant()).rejects.toMatchObject({ code: 'denied' })
    await expect(w.begun[0]?.grant()).rejects.toMatchObject({ code: 'denied' })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('reads denied when the person allowed other groups only, or nothing, so a decline looks like a taken-back right', async () => {
    const w = world(async () => ({ decision: 'remembered' as const, groups: [{ code: 'PAY_0_1', groups: [] }] }))
    await w.send('pay.request', { request: REQUEST })
    await expect(w.begun[0]?.grant()).rejects.toMatchObject({ code: 'denied' })
  })

  it('aborts the signal the host holds when the person takes the right back', async () => {
    const w = world()
    await w.send('pay.request', { request: REQUEST })
    const grant = await w.begun[0]?.grant()
    expect(grant?.signal.aborted).toBe(false)
    expect(w.ledger.revoke(APP, 'PAY_0_1', 'request')).toBe(true)
    expect(grant?.signal.aborted).toBe(true)
    grant?.release()
  })

  it('tells the host whether the person has the payments standard switched off, as a state it reads: the right is held and the signal is not aborted', async () => {
    const off = new Set<string>()
    const w = world(undefined, { isOn: (moduleCode) => !off.has(moduleCode) })
    await w.send('pay.request', { request: REQUEST })
    const grant = await w.begun[0]?.grant()
    expect(grant?.standardOff?.()).toBe(false)
    off.add('PAY_0_1')
    expect(grant?.standardOff?.()).toBe(true)
    expect(grant?.signal.aborted).toBe(false)
    expect(w.ledger.has(APP, 'PAY_0_1', 'request')).toBe(true)
    off.delete('PAY_0_1')
    expect(grant?.standardOff?.()).toBe(false)
    off.add('NAMES_0_1')
    expect(grant?.standardOff?.(), 'another standard is not this one').toBe(false)
    grant?.release()
  })

  it('is unavailable when something must be asked and nothing can ask', async () => {
    const w = world(undefined)
    const { askCodeGrant: _, ...quiet } = w.ctx
    await w.send('pay.request', { request: REQUEST }, frameFor(APP), quiet)
    await expect(w.begun[0]?.grant()).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('asks about the site the browser derived, so one site\'s answer is not another\'s', async () => {
    const origins: string[] = []
    const w = world(async (origin) => { origins.push(origin); return allow() })
    await w.send('pay.request', { request: REQUEST }, frameFor(APP))
    await w.send('pay.request', { request: REQUEST }, frameFor(OTHER))
    for (const call of w.begun) (await call.grant()).release()
    expect(origins).toEqual([APP, OTHER])
  })

  it('reports whether the asking page is still on, from the tab that asked', async () => {
    const w = world()
    const frame = frameFor(APP)
    await w.send('pay.request', { request: REQUEST }, frame)
    expect(w.begun[0]?.stillOn()).toBe(true)
    ;(frame.sender as { isDestroyed: () => boolean }).isDestroyed = () => true
    expect(w.begun[0]?.stillOn()).toBe(false)
  })
})

describe('pay.status', () => {
  it('hands the host the derived origin, the id and the status the page last read', async () => {
    const w = world()
    expect(await w.send('pay.status', { id: 'pay_1' })).toEqual({ id: 'req-1', ok: true, result: { status: 'asking' } })
    await w.send('pay.status', { id: 'pay_1', since: 'asking' })
    expect(w.polled).toHaveLength(2)
    expect(w.polled[0]).toMatchObject({ origin: APP, id: 'pay_1' })
    expect(w.polled[0]).not.toHaveProperty('since')
    expect(w.polled[1]).toMatchObject({ origin: APP, id: 'pay_1', since: 'asking' })
    expect(w.polled[1]?.abandoned).toBeInstanceOf(AbortSignal)
  })

  it('derives the origin from the frame, and refuses a payload that names one', async () => {
    const w = world()
    await w.send('pay.status', { id: 'pay_1' }, frameFor(OTHER))
    expect(await w.send('pay.status', { id: 'pay_1', origin: OTHER })).toMatchObject({ ok: false, code: 'invalid' })
    expect(w.polled.map((call) => call.origin)).toEqual([OTHER])
  })

  it('refuses a payload with no id, a long id, an unknown status, or any other key', async () => {
    const w = world()
    const bad: unknown[] = [null, {}, { id: '' }, { id: 5 }, { id: 'x'.repeat(129) }, { id: 'p', since: 'done' }, { id: 'p', since: 5 }, { id: 'p', extra: 1 }]
    for (const payload of bad) expect(await w.send('pay.status', payload), JSON.stringify(payload)).toMatchObject({ ok: false, code: 'invalid' })
    expect(w.polled).toEqual([])
  })

  it('is unavailable where no host takes payments', async () => {
    const w = world()
    expect(await w.send('pay.status', { id: 'p' }, frameFor(APP), null)).toMatchObject({ ok: false, code: 'unavailable' })
  })
})

describe('PAY_0_1 is reached through pay.request alone', () => {
  it('hands orivon.use no handle after the grant, and refuses a forged use.call before any payment begins', async () => {
    const w = world()
    // The router the browser runs holds no provider for PAY_0_1 in either table (src/main/standards/tests/install-standards.test.ts proves it): it counts none and a call reaches nothing.
    const useRouter = { hasProvider: () => false, call: async () => { throw fail('unavailable', 'no provider') } }
    const plans: CodeGrantPlan[] = []
    const ctx: ControlCtx = { ...w.ctx, standards: { useRouter }, askCodeGrant: async (_origin, plan) => { plans.push(plan); return allow() } }

    const requested = await w.send('use.request', { codes: ['PAY_0_1'] }, frameFor(APP), ctx)
    expect(requested).toMatchObject({ ok: true, result: [null] })
    expect(plans).toHaveLength(1)

    const forged = await w.send('use.call', { code: 'PAY_0_1', fn: 'request', args: [] }, frameFor(APP), ctx)
    expect(forged).toMatchObject({ ok: false })
    expect(forged).not.toMatchObject({ ok: true })
    expect(w.begun).toEqual([])
    expect(plans).toHaveLength(1)
  })
})

// use.request, use.call and use.cancel over the control channel: the shape checked before routing, one question for many
// codes, the browser (never the page) setting caller and deadline, and the cancel and in-flight rules. The broker half is
// ../../capabilities/tests/use.test.ts's; the router and the question are main's.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { RequestEnvelope } from '../../../contracts/ipc.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { fail } from '../../errors.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer, CodeGrantCaller, CodeGrantPlan, UseCall, UseCtx, UseRouter } from '../../use-contracts.js'
import { handleControlRequest } from '../ipc.js'
import { createControlLimiter } from '../control-limiter.js'
import { APP, OTHER, envelope, fakePortPair, fakeTransport, frameFor, stubBroker } from './ipc.test-helpers.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { leavingPage } from './page-sender.js'
import type { LeavingPage } from './page-sender.js'

const NET = 'BTC_NET_0_1'
const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

function world (options: { deadlineMs?: number, noDeadline?: true, resultOf?: unknown } = {}) {
  const calls: BrokerCall[] = []
  const module = moduleJson()
  if (options.deadlineMs !== undefined) module.functions.getBlockHeight.deadlineMs = options.deadlineMs
  if (options.noDeadline === true) {
    module.functions.getBlockHeight.effect = 'account'
    delete module.functions.getBlockHeight.deadlineMs
  }
  const ledger = new CodeGrantLedger({ now: Date.now })
  const registry = createStandardRegistry([module as StandardModule])
  const real = createUseCapability({ ledger, standards: registry, now: Date.now, canonical: (origin) => origin })
  const broker = stubBroker(calls, { use: real })
  const transport = fakeTransport(fakePortPair().pair)
  return { calls, ledger, real, broker, transport }
}

const allow = (code: string, groups: string[], decision: CodeGrantAnswer['decision'] = 'remembered'): CodeGrantAnswer => ({ decision, groups: [{ code, groups }] })
const call = (id: string, payload: unknown, timeoutMs = 5_000): RequestEnvelope<unknown> => ({ id, method: 'use.call', payload, timeoutMs })
const height = { code: NET, fn: 'getBlockHeight', args: [] }
const grantRead = (w: ReturnType<typeof world>, origin = APP): void => { w.real.grant(origin, w.real.plan(origin, [NET]), allow(NET, ['read'])) }
const grantAll = (w: ReturnType<typeof world>): void => { w.real.grant(APP, w.real.plan(APP, [NET]), allow(NET, ['read', 'broadcast'])) }

function ctxWith ({ standards, ...parts }: Omit<UseCtx, 'standards'> & { standards?: UseRouter }): UseCtx & { requestGrant: undefined } {
  return { requestGrant: undefined, ...parts, ...(standards === undefined ? {} : { standards: { useRouter: standards } }) }
}

afterEach(() => { vi.useRealTimers() })

describe('use.request', () => {
  it('asks once for two codes, in one plan, then answers one handle spec per code in the order asked', async () => {
    const w = world()
    const plans: CodeGrantPlan[] = []
    const ctx = ctxWith({
      askCodeGrant: async (_origin, plan) => { plans.push(plan); return allow(NET, ['read']) },
      standards: { hasProvider: () => true, call: async () => 1 }
    })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET, 'XMR_0_1'] }), w.transport, undefined, ctx)

    expect(plans).toHaveLength(1)
    expect(plans[0]?.codes.map((code) => code.code)).toEqual([NET, 'XMR_0_1'])
    expect(response).toEqual({ id: 'req-1', ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }, null] })
  })

  it('shows an unknown code the same generic row and answers it null after Allow, without a second question', async () => {
    const w = world()
    let asked = 0
    const ctx = ctxWith({ askCodeGrant: async (_origin, plan) => { asked += 1; expect(plan.codes[0]).toEqual({ code: 'XMR_0_1', known: false, groups: [], declined: false }); return allow('XMR_0_1', ['send']) }, standards: { hasProvider: () => true, call: async () => 1 } })
    const first = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: ['XMR_0_1'] }), w.transport, undefined, ctx)
    const second = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: ['XMR_0_1'] }), w.transport, undefined, ctx)

    expect(first).toMatchObject({ ok: true, result: [null] })
    expect(second).toMatchObject({ ok: true, result: [null] })
    expect(asked).toBe(1)
  })

  it('consults no provider before the person has answered', async () => {
    const w = world()
    const order: string[] = []
    const ctx = ctxWith({
      askCodeGrant: async () => { order.push('asked'); return allow(NET, ['read']) },
      standards: { hasProvider: () => { order.push('provider'); return true }, call: async () => 1 }
    })
    await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(order[0]).toBe('asked')
    expect(order.slice(1).every((step) => step === 'provider')).toBe(true)
  })

  it('answers denied with no platformCode when the person says Not now, and consults no provider', async () => {
    const w = world()
    let providers = 0
    const ctx = ctxWith({ askCodeGrant: async () => ({ decision: 'not-now' as const, groups: [] }), standards: { hasProvider: () => { providers += 1; return true }, call: async () => 1 } })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
    expect(response).not.toHaveProperty('platformCode')
    expect(providers).toBe(0)
  })

  it('answers a code declined earlier in the visit null, with no new question: a repeat shows nothing a first answer did not', async () => {
    const w = world()
    let asked = 0
    const ctx = ctxWith({ askCodeGrant: async () => { asked += 1; return { decision: 'not-now' as const, groups: [] } }, standards: { hasProvider: () => true, call: async () => 1 } })
    await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    const again = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(again).toMatchObject({ ok: true, result: [null] })
    expect(asked).toBe(1)
  })

  it('does not ask when everything is already granted, and answers a handle only when a provider exists', async () => {
    const w = world()
    grantAll(w)
    let asked = 0
    const ctx = (provided: boolean) => ctxWith({ askCodeGrant: async () => { asked += 1; return allow(NET, ['read']) }, standards: { hasProvider: () => provided, call: async () => 1 } })

    const withProvider = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET], groups: ['read'] }), w.transport, undefined, ctx(true))
    const without = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx(false))

    expect(withProvider).toMatchObject({ ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    expect(without).toMatchObject({ ok: true, result: [null] })
    expect(asked).toBe(0)
  })

  it('waits once for the providers of a code that are being decided, then answers its handle, and answers null at once when nothing is being decided', async () => {
    const w = world()
    grantAll(w)
    let decided = false
    let settlings = 0
    let end!: () => void
    const deciding = new Promise<void>((resolve) => { end = () => { decided = true; resolve() } })
    const router: UseRouter = { hasProvider: () => decided, settling: () => { settlings += 1; return decided ? undefined : deciding }, call: async () => 1 }

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const waiting = handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET], groups: ['read'] }), w.transport, undefined, ctxWith({ standards: router }))
    let answered = false
    void waiting.then(() => { answered = true })
    await tick()
    expect(answered, 'held while the providers are being decided').toBe(false)
    end()
    expect(await waiting).toMatchObject({ ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    expect(settlings).toBe(1)
    expect(warn.mock.calls.map((line) => String(line[0])), 'one line for the report: the code and how the wait ended, no site').toEqual([expect.stringMatching(/^\[use\] a request of BTC_NET_0_1 found no provider while its providers were being decided, and waited \d+ ms: they were decided$/)])
    expect(String(warn.mock.calls[0]?.[0])).not.toContain(APP)
    warn.mockRestore()

    decided = false
    settlings = 0
    const nothing: UseRouter = { hasProvider: () => false, settling: () => { settlings += 1; return undefined }, call: async () => 1 }
    const at = Date.now()
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET], groups: ['read'] }), w.transport, undefined, ctxWith({ standards: nothing }))).toMatchObject({ ok: true, result: [null] })
    expect(Date.now() - at, 'no wait for a code nothing is deciding for').toBeLessThan(500)
    expect(settlings).toBe(1)
  })

  it('does not ask what is being decided for a code that has a provider, and adds no time to the request\'s own', async () => {
    const w = world()
    grantAll(w)
    let settlings = 0
    const served: UseRouter = { hasProvider: () => true, settling: () => { settlings += 1; return undefined }, call: async () => 1 }
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET], groups: ['read'] }), w.transport, undefined, ctxWith({ standards: served }))).toMatchObject({ ok: true })
    expect(settlings).toBe(0)

    const never: UseRouter = { hasProvider: () => false, settling: () => new Promise<void>(() => {}), call: async () => 1 }
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET], groups: ['read'] }, 60), w.transport, undefined, ctxWith({ standards: never }))
    expect(response, 'the request ends at its own time, as any request does').toMatchObject({ ok: false, code: 'timeout' })
    quiet.mockRestore()
  })

  it('answers a code the person declined null at once while another page waits for that code\'s first read, asks nothing of what is being decided, and writes no line for it', async () => {
    const w = world()
    grantRead(w, OTHER)
    let settlings = 0
    let end!: () => void
    const deciding = new Promise<void>((resolve) => { end = resolve })
    let decided = false
    const router: UseRouter = { hasProvider: () => decided, settling: () => { settlings += 1; return decided ? undefined : deciding }, call: async () => 1 }
    const declined = ctxWith({ askCodeGrant: async () => ({ decision: 'not-now' as const, groups: [] }), standards: router })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, declined)).toMatchObject({ ok: false, code: 'denied' })

    // A page the person gave the code to is held while the first read is on its way.
    const waiting = handleControlRequest(w.broker, frameFor(OTHER), envelope('use.request', { codes: [NET], groups: ['read'] }), w.transport, undefined, declined)
    await tick()
    expect(settlings, 'the granted page is held').toBe(1)

    const at = Date.now()
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, declined), 'the declined page is told what a page with no Account on is told').toMatchObject({ ok: true, result: [null] })
    expect(Date.now() - at, 'no wait: a clock tells a page nothing of what is installed').toBeLessThan(500)
    expect(settlings, 'what is being decided was never asked about for the declined code').toBe(1)

    decided = true
    end()
    expect(await waiting).toMatchObject({ ok: true, result: [{ code: NET }] })
    expect(warn.mock.calls.filter((line) => String(line[0]).includes('found no provider')), 'one line, for the page that waited').toHaveLength(1)
    warn.mockRestore()
    quiet.mockRestore()
  })

  it('waits for no code the page was never given, whatever else the request asks', async () => {
    const w = world()
    let settlings = 0
    const router: UseRouter = { hasProvider: () => false, settling: () => { settlings += 1; return new Promise<void>(() => {}) }, call: async () => 1 }
    const never = ctxWith({ askCodeGrant: async () => allow(NET, []), standards: router })
    const at = Date.now()
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, never)).toMatchObject({ ok: true, result: [null] })
    expect(Date.now() - at).toBeLessThan(500)
    expect(settlings).toBe(0)
  })

  it('names in its report line only the codes it waited for, never a code a site defined', async () => {
    const w = world()
    grantAll(w)
    const defined = 'SHOP_0_1@shop.eth'
    const asked: string[] = []
    let end!: () => void
    const deciding = new Promise<void>((resolve) => { end = resolve })
    const router: UseRouter = { hasProvider: () => false, settling: (code) => { asked.push(code); return deciding }, call: async () => 1 }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const waiting = handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET, defined] }), w.transport, undefined, ctxWith({ askCodeGrant: async () => allow(defined, ['send']), standards: router }))
    await tick()
    end()
    expect(await waiting).toMatchObject({ ok: true, result: [null, null] })
    expect(asked, 'only a code the page holds is asked about').toEqual([NET])
    const lines = warn.mock.calls.map((line) => String(line[0])).filter((line) => line.includes('found no provider'))
    warn.mockRestore()
    expect(lines).toEqual([expect.stringMatching(/^\[use\] a request of BTC_NET_0_1 found no provider /)])
    expect(lines.join('\n')).not.toContain('shop.eth')
  })

  it.each([
    ['its document is replaced by another', (page: LeavingPage) => { page.navigate() }],
    ['its process is gone', (page: LeavingPage) => { page.crash() }],
    ['its tab is closed', (page: LeavingPage) => { page.close() }]
  ])('ends the wait for the providers, and answers the page closed, when %s', async (_name, leave) => {
    const w = world()
    grantAll(w)
    const router: UseRouter = { hasProvider: () => false, settling: () => new Promise<void>(() => {}), call: async () => 1 }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const page = leavingPage(APP)
    let response: unknown
    const running = handleControlRequest(w.broker, page.event, { id: 'req-1', method: 'use.request', payload: { codes: [NET], groups: ['read'] }, timeoutMs: 60_000 }, w.transport, undefined, ctxWith({ standards: router })).then((value) => { response = value })
    await tick()
    expect(response, 'held while the providers are being decided, with its own time far off').toBeUndefined()
    leave(page)
    await running
    expect(response).toMatchObject({ ok: false, code: 'closed' })
    warn.mockRestore()
  })

  it('asks the provider table about the principal the broker derived, never one from the payload', async () => {
    const w = world()
    grantAll(w)
    const callers: string[] = []
    const ctx = ctxWith({ standards: { hasProvider: (_code, caller) => { callers.push(caller); return true }, call: async () => 1 } })
    await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(callers).toEqual([APP])
  })

  it('is unavailable when something must be asked and nothing can ask', async () => {
    const w = world()
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctxWith({ standards: { hasProvider: () => true, call: async () => 1 } }))
    expect(response).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('crosses a question that failed as unavailable and records nothing', async () => {
    const w = world()
    const ctx = ctxWith({ askCodeGrant: async () => { throw new Error('window closed') } })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(response).toMatchObject({ ok: false, code: 'unavailable' })
    expect(w.ledger.granted(APP)).toEqual([])
  })

  it('refuses a malformed request before the broker is asked anything', async () => {
    const w = world()
    const bad: unknown[] = [null, {}, { codes: [] }, { codes: ['nope'] }, { codes: Array.from({ length: USE_LIMITS.codesPerCall + 1 }, () => NET) }, { codes: [NET], groups: ['READ'] }, { codes: [NET], origin: OTHER }]
    for (const payload of bad) {
      const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', payload), w.transport, undefined, ctxWith({}))
      expect(response).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(w.calls).toEqual([])
  })
})

describe('use.request carrying a budget of its own', () => {
  it('refuses a page that sends a figure for what it may use through an integration, or a budget, asks nothing and records nothing', async () => {
    const w = world()
    let asked = 0
    const ctx = ctxWith({ askCodeGrant: async () => { asked += 1; return allow(NET, ['read']) } })
    const figure = { code: 'TOKENS_0_1@tokens.eth', group: 'spend', dailyBudget: 1_000_000_000 }
    const smuggled: unknown[] = [{ codes: [NET], through: { read: figure } }, { codes: [NET], throughBudgets: [figure] }, { codes: [NET], budgets: { read: 1 } }, { codes: [NET], amounts: { r0: 1 } }]
    for (const payload of smuggled) {
      const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', payload), w.transport, undefined, ctx)
      expect(response, JSON.stringify(payload)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(asked).toBe(0)
    expect(w.ledger.granted(APP)).toEqual([])
  })

  it('records a figure only from the answer of the question main asks, never from the request', async () => {
    const w = world()
    const ctx = ctxWith({ askCodeGrant: async () => allow(NET, ['read']), standards: { hasProvider: () => true, call: async () => 1 } })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(response).toMatchObject({ ok: true })
    const rows = w.ledger.granted(APP)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.throughBudgets === undefined)).toBe(true)
  })
})

describe('use.request after a Not now, and while a question is open', () => {
  const deferred = <T>(): { promise: Promise<T>, resolve: (value: T) => void, reject: (error: unknown) => void } => {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((done, failed) => { resolve = done; reject = failed })
    return { promise, resolve, reject }
  }
  const providers = { hasProvider: () => true, call: async () => 1 }

  it('answers every later code null without a question once the person said Not now: aliases, a profile, unknown codes and lower minors', async () => {
    const w = world()
    const frame = frameFor(APP)
    let asked = 0
    const ctx = ctxWith({ askCodeGrant: async () => { asked += 1; return { decision: 'not-now' as const, groups: [] } }, standards: providers })
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'denied' })

    const aliases = ['BTC_NET_0_1_READONLY', 'ZZZ_0_1', 'ZZZ_0_2', 'XMR_1_3', 'BTC_NET_0_0', 'BTC_NET_0_1@evil.example']
    for (const code of aliases) {
      expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [code] }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: [null] })
    }
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET, ...aliases] }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: Array.from({ length: aliases.length + 1 }, () => null) })
    expect(asked).toBe(1)

    w.ledger.dropOrigin(APP)
    await handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ZZZ_0_9'] }), w.transport, undefined, ctx)
    expect(asked).toBe(2)
  })

  it('refuses a second question from a frame with limit while its first is open, and asks the person once', async () => {
    const w = world()
    const frame = frameFor(APP)
    const open = deferred<CodeGrantAnswer>()
    let asked = 0
    const ctx = ctxWith({ askCodeGrant: async () => { asked += 1; return await open.promise }, standards: providers })
    const first = handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    await tick()

    const second = await handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ZZZ_0_1'] }), w.transport, undefined, ctx)
    const third = await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(second).toMatchObject({ ok: false, code: 'limit' })
    expect(third).toMatchObject({ ok: false, code: 'limit' })
    expect(asked).toBe(1)

    open.resolve(allow(NET, ['read']))
    expect(await first).toMatchObject({ ok: true, result: [{ code: NET }] })
  })

  it('takes the next question once the first is answered, and once it failed', async () => {
    const w = world()
    const frame = frameFor(APP)
    let asked = 0
    const ctx = ctxWith({
      askCodeGrant: async () => { asked += 1; if (asked === 1) throw new Error('window closed'); return allow('XMR_0_1', ['send'], 'this-time') },
      standards: providers
    })
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['XMR_0_1'] }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: [null] })
    expect(asked).toBe(2)
  })

  it('holds the place of a question until the asker settles, even after the request\'s own budget ran out', async () => {
    const w = world()
    const frame = frameFor(APP)
    const open = deferred<CodeGrantAnswer>()
    const ctx = ctxWith({ askCodeGrant: async () => await open.promise, standards: providers })
    const timedOut = await handleControlRequest(w.broker, frame, { ...envelope('use.request', { codes: [NET] }), timeoutMs: 5 }, w.transport, undefined, ctx)
    expect(timedOut).toMatchObject({ ok: false, code: 'timeout' })
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'limit' })
    open.resolve({ decision: 'not-now', groups: [] })
    await tick()
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: [null] })
  })

  it('still answers a request that needs no question while one is open, and keeps frames and origins apart', async () => {
    const w = world()
    grantRead(w)
    const frame = frameFor(APP)
    const open = deferred<CodeGrantAnswer>()
    let asked = 0
    const ctx = ctxWith({ askCodeGrant: async () => { asked += 1; return await open.promise }, standards: providers })
    const first = handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ZZZ_0_1'] }), w.transport, undefined, ctx)
    await tick()

    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET], groups: ['read'] }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: [{ code: NET }] })
    const otherFrame = handleControlRequest(w.broker, frameFor(OTHER), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    const sameOriginOtherFrame = handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: ['ZZZ_0_2'] }), w.transport, undefined, ctx)
    await tick()
    expect(asked).toBe(3)

    open.resolve({ decision: 'not-now', groups: [] })
    await Promise.all([first, otherFrame, sameOriginOtherFrame])
  })

  it('does not carry a frame\'s open question over to the next origin loaded in it', async () => {
    const w = world()
    const frame = frameFor(APP)
    const open = deferred<CodeGrantAnswer>()
    let asked = 0
    const ctx = ctxWith({ askCodeGrant: async () => { asked += 1; return await open.promise }, standards: providers })
    const first = handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ZZZ_0_1'] }), w.transport, undefined, ctx)
    await tick()

    const next = 'https://next.app.example'
    const moved = frame.senderFrame as { origin: string, url: string }
    moved.origin = next
    moved.url = `${next}/index.html`
    const second = handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ZZZ_0_2'] }), w.transport, undefined, ctx)
    await tick()
    expect(asked).toBe(2)

    open.resolve({ decision: 'this-time', groups: [] })
    await Promise.all([first, second])
  })
})

describe('use.request and the page that asked', () => {
  const providers = { hasProvider: () => true, call: async () => 1 }
  const leave = (event: ReturnType<typeof frameFor>, to: string): void => {
    const frame = event.senderFrame as { origin: string, url: string }
    frame.origin = to
    frame.url = `${to}/index.html`
  }

  it('hands the asker the page that asked, built from the sending frame and never from the payload', async () => {
    const w = world()
    const event = frameFor(APP)
    const seen: CodeGrantCaller[] = []
    const senders: unknown[] = []
    const ctx = ctxWith({ askCodeGrant: async (_origin, _plan, caller) => { seen.push(caller); return allow(NET, ['read']) }, standards: providers })
    await handleControlRequest(w.broker, event, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx, undefined, undefined, (sender) => { senders.push(sender); return 'the window' })

    expect(seen).toHaveLength(1)
    expect(seen[0]?.id).toBe(event.sender)
    expect(seen[0]?.contents?.()).toBe(event.sender)
    expect(seen[0]?.window()).toBe('the window')
    expect(senders).toEqual([event.sender])
    expect(seen[0]?.stillOn(APP)).toBe(true)
    expect(seen[0]?.stillOn(OTHER)).toBe(false)
  })

  it('records no grant when the page went to another site while the question was open, and answers closed', async () => {
    const w = world()
    const event = frameFor(APP)
    const ctx = ctxWith({ askCodeGrant: async () => { leave(event, OTHER); return allow(NET, ['read'], 'remembered') }, standards: providers })
    const response = await handleControlRequest(w.broker, event, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: false, code: 'closed' })
    expect(w.ledger.granted(APP)).toEqual([])
    expect(w.ledger.has(APP, NET, 'read')).toBe(false)
  })

  it('records no this-time row for a tab that closed before the answer, so a later visit holds nothing', async () => {
    const w = world()
    const event = frameFor(APP)
    let closed = false
    const sender = { ...event.sender, isDestroyed: () => closed }
    const ctx = ctxWith({ askCodeGrant: async () => { closed = true; return allow(NET, ['read'], 'this-time') }, standards: providers })
    const response = await handleControlRequest(w.broker, { ...event, sender }, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: false, code: 'closed' })
    expect(w.ledger.has(APP, NET, 'read')).toBe(false)
  })

  it('records no Not now for a page that left, so the next page of the site is asked', async () => {
    const w = world()
    const event = frameFor(APP)
    const ctx = ctxWith({ askCodeGrant: async () => { leave(event, OTHER); return { decision: 'not-now' as const, groups: [] } }, standards: providers })
    await handleControlRequest(w.broker, event, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(w.real.plan(APP, [NET]).unasked).toBe(true)
    expect(w.real.plan(APP, [NET]).codes[0]?.declined).toBe(false)
  })

  it('still grants when the page is where it was when the person answered', async () => {
    const w = world()
    const ctx = ctxWith({ askCodeGrant: async () => allow(NET, ['read']), standards: providers })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: true, result: [{ code: NET }] })
    expect(w.ledger.has(APP, NET, 'read')).toBe(true)
  })
})

describe('use.request, for the source a page was loaded from', () => {
  it.each(['checked', 'unchecked-https', 'unchecked-http'] as const)('records a grant the asker marked given under a %s source', async (under) => {
    const w = world()
    const ctx = ctxWith({ askCodeGrant: async () => ({ ...allow(NET, ['read']), givenUnder: under }), standards: { hasProvider: () => true, call: async () => 1 } })
    await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(w.ledger.granted(APP)).toMatchObject([{ code: NET, group: 'read', givenUnder: under }])
  })

  it('records no source for a grant the asker did not mark', async () => {
    const w = world()
    const ctx = ctxWith({ askCodeGrant: async () => allow(NET, ['read']), standards: { hasProvider: () => true, call: async () => 1 } })
    await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(w.ledger.granted(APP)[0]?.givenUnder).toBeUndefined()
  })
})

describe('use.call', () => {
  it('routes with the sender-frame principal at depth 1 and the module\'s own deadline, whatever the envelope allows', async () => {
    const w = world()
    grantRead(w)
    const routed: UseCall[] = []
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (c) => { routed.push(c); return 812_345 } } })
    const before = Date.now()
    const response = await handleControlRequest(w.broker, frameFor(APP), call('c1', height, 3_600_000), w.transport, undefined, ctx)

    expect(response).toEqual({ id: 'c1', ok: true, result: 812_345 })
    expect(routed).toHaveLength(1)
    expect(routed[0]).toMatchObject({ caller: APP, depth: 1, code: NET, fn: 'getBlockHeight', args: [] })
    expect(routed[0]?.deadlineAt).toBeGreaterThanOrEqual(before + 10_000)
    expect(routed[0]?.deadlineAt).toBeLessThanOrEqual(Date.now() + 10_000)
  })

  it('refuses a payload that tries to set the deadline, the caller or the origin', async () => {
    const w = world()
    grantRead(w)
    const routed: UseCall[] = []
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (c) => { routed.push(c); return 1 } } })
    for (const extra of [{ deadlineAt: 1 }, { deadlineMs: 1 }, { caller: 'internal:browser' }, { origin: OTHER }, { depth: 0 }, { onBehalfOf: OTHER }]) {
      const response = await handleControlRequest(w.broker, frameFor(APP), call('c1', { ...height, ...extra }), w.transport, undefined, ctx)
      expect(response).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(routed).toEqual([])
  })

  it('refuses an argument list past 16 and a payload past the byte budget, without asking the broker', async () => {
    const w = world()
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async () => 1 } })
    for (const args of [Array.from({ length: 17 }, () => 0), [new Uint8Array(USE_LIMITS.callPayloadBytes + 1)], ['é'.repeat(USE_LIMITS.callPayloadBytes)]]) {
      const response = await handleControlRequest(w.broker, frameFor(APP), call('c1', { code: NET, fn: 'getUTXOs', args }), w.transport, undefined, ctx)
      expect(response).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(w.calls).toEqual([])
  })

  it('is denied for a function whose group was never granted, and the router hears nothing', async () => {
    const w = world()
    grantRead(w)
    let routed = 0
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async () => { routed += 1; return 'x' } } })
    const response = await handleControlRequest(w.broker, frameFor(APP), call('c1', { code: NET, fn: 'broadcastTransaction', args: [new Uint8Array(1)] }), w.transport, undefined, ctx)
    expect(response).toEqual({ id: 'c1', ok: false, code: 'denied', message: expect.any(String) })
    expect(routed).toBe(0)
  })

  it('is unavailable with no router, and frees the slot it took', async () => {
    const w = world()
    grantRead(w)
    for (let i = 0; i < USE_LIMITS.inFlightPerCode + 2; i += 1) {
      const response = await handleControlRequest(w.broker, frameFor(APP), call(`c${i}`, height), w.transport, undefined, ctxWith({}))
      expect(response).toMatchObject({ ok: false, code: 'unavailable' })
    }
  })

  it('answers unavailable for an answer that breaks the declared shape, and denied once the grant is revoked meanwhile', async () => {
    const w = world()
    grantRead(w)
    const malformed = ctxWith({ standards: { hasProvider: () => true, call: async () => 'not a number' } })
    expect(await handleControlRequest(w.broker, frameFor(APP), call('c1', height), w.transport, undefined, malformed)).toMatchObject({ ok: false, code: 'unavailable' })

    const revoking = ctxWith({ standards: { hasProvider: () => true, call: async () => { w.real.revoke(APP, NET); return 5 } } })
    expect(await handleControlRequest(w.broker, frameFor(APP), call('c2', height), w.transport, undefined, revoking)).toMatchObject({ ok: false, code: 'denied' })
  })

  it('passes a router refusal through as the closed code it is', async () => {
    const w = world()
    grantRead(w)
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async () => { throw fail('limit', 'too frequent') } } })
    expect(await handleControlRequest(w.broker, frameFor(APP), call('c1', height), w.transport, undefined, ctx)).toEqual({ id: 'c1', ok: false, code: 'limit', message: 'too frequent' })
  })

  it('holds a router that ignores its signal to the module\'s deadline, and frees the slot', async () => {
    const w = world({ deadlineMs: 30 })
    grantRead(w)
    const signals: AbortSignal[] = []
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (_c, signal) => { signals.push(signal); return await new Promise(() => {}) } } })
    const response = await handleControlRequest(w.broker, frameFor(APP), call('c1', height, 3_600_000), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: false, code: 'timeout' })
    expect(signals[0]?.aborted).toBe(true)
    const held = Array.from({ length: USE_LIMITS.inFlightPerCode }, () => w.real.authorize(APP, NET, 'getBlockHeight', []))
    for (const slot of held) slot.release()
  })

  it('sets no timer for a function whose module declares no deadline: it is ended by its asker, its router or its grant, and the router is given no deadline', async () => {
    vi.useFakeTimers()
    const w = world({ noDeadline: true })
    grantRead(w)
    const routed: UseCall[] = []
    let answer: (value: number) => void = () => {}
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (c) => { routed.push(c); return await new Promise<number>((resolve) => { answer = resolve }) } } })
    let response: unknown
    const running = handleControlRequest(w.broker, frameFor(APP), call('c1', height, 36_000_000), w.transport, undefined, ctx).then((value) => { response = value })
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(response, 'an hour passed and nothing ended it').toBeUndefined()
    expect(routed[0]?.deadlineAt).toBe(Infinity)
    answer(812000)
    await running
    expect(response).toMatchObject({ ok: true, result: 812000 })
  })

  it('stops a call in flight when its grant is revoked: the router\'s signal aborts, the slot frees and the call answers denied', async () => {
    const w = world()
    grantRead(w)
    const signals: AbortSignal[] = []
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (_c, signal) => { signals.push(signal); return await new Promise(() => {}) } } })
    const running = handleControlRequest(w.broker, frameFor(APP), call('c1', height), w.transport, undefined, ctx)
    await tick()
    expect(signals[0]?.aborted).toBe(false)

    w.real.revoke(APP, NET, 'read')

    expect(await running).toMatchObject({ ok: false, code: 'denied' })
    expect(signals[0]?.aborted).toBe(true)
    grantRead(w)
    const held = Array.from({ length: USE_LIMITS.inFlightPerCode }, () => w.real.authorize(APP, NET, 'getBlockHeight', []))
    for (const slot of held) slot.release()
  })

  it('stops a call that the envelope\'s own budget abandoned, and frees its slot', async () => {
    const w = world()
    grantRead(w)
    const signals: AbortSignal[] = []
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (_c, signal) => { signals.push(signal); return await new Promise(() => {}) } } })
    const response = await handleControlRequest(w.broker, frameFor(APP), call('c1', height, 20), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: false, code: 'timeout' })
    await tick()
    expect(signals[0]?.aborted).toBe(true)
  })

  it('holds a page looping one function to 16 in flight, and a seventeenth is limit', async () => {
    const w = world()
    grantRead(w)
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async () => await new Promise(() => {}) } })
    const pending = Array.from({ length: USE_LIMITS.inFlightPerCode }, (_, i) => handleControlRequest(w.broker, frameFor(APP), call(`c${i}`, height, 200), w.transport, undefined, ctx))
    await tick()
    const over = await handleControlRequest(w.broker, frameFor(APP), call('over', height), w.transport, undefined, ctx)

    expect(over).toMatchObject({ ok: false, code: 'limit' })
    expect((await Promise.all(pending)).every((response) => !response.ok && response.code === 'timeout')).toBe(true)
    await tick()
    const again = await handleControlRequest(w.broker, frameFor(APP), call('after', height, 50), w.transport, undefined, ctx)
    expect(again).toMatchObject({ ok: false, code: 'timeout' })
  })

  it('draws every use call on the origin\'s control budget, so a refused one never reaches the broker', async () => {
    const w = world()
    grantRead(w)
    const limiter = { tryConsume: () => false }
    const response = await handleControlRequest(w.broker, frameFor(APP), call('c1', height), w.transport, limiter, ctxWith({}))
    expect(response).toMatchObject({ ok: false, code: 'limit' })
    expect(w.calls).toEqual([])
  })
})

describe('ETH_NET_0_1 call answers', () => {
  const ethWorld = () => {
    const calls: BrokerCall[] = []
    const ledger = new CodeGrantLedger({ now: Date.now })
    const real = createUseCapability({ ledger, standards: createStandardRegistry(OFFICIAL_MODULES), now: Date.now, canonical: (origin) => origin })
    real.grant(APP, real.plan(APP, ['ETH_NET_0_1']), allow('ETH_NET_0_1', ['read']))
    return { broker: stubBroker(calls, { use: real }), transport: fakeTransport(fakePortPair().pair) }
  }
  const bytes = new Uint8Array([1])
  const run = async (answer: unknown): Promise<unknown> => {
    const w = ethWorld()
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async () => answer } })
    return await handleControlRequest(w.broker, frameFor(APP), call('c1', { code: 'ETH_NET_0_1', fn: 'call', args: [{}] }), w.transport, undefined, ctx)
  }

  it('accepts exactly one of data, revert and offchainLookup', async () => {
    expect(await run({ data: bytes, revert: null, offchainLookup: null })).toMatchObject({ ok: true })
    expect(await run({ data: null, revert: null, offchainLookup: bytes })).toMatchObject({ ok: true })
  })

  it('refuses none set and two set as invalid', async () => {
    expect(await run({ data: null, revert: null, offchainLookup: null })).toMatchObject({ ok: false, code: 'invalid' })
    expect(await run({ data: bytes, revert: bytes, offchainLookup: null })).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('use.cancel', () => {
  it('aborts the router\'s signal for the call it names, and that call answers closed', async () => {
    const w = world()
    grantRead(w)
    const signals: AbortSignal[] = []
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (_c, signal) => { signals.push(signal); return await new Promise(() => {}) } } })
    const frame = frameFor(APP)
    const running = handleControlRequest(w.broker, frame, call('c1', height), w.transport, undefined, ctx)
    await tick()

    const cancel = await handleControlRequest(w.broker, frame, { id: 'x', method: 'use.cancel', payload: { requestId: 'c1' }, timeoutMs: 1_000 }, w.transport, undefined, ctx)

    expect(cancel).toEqual({ id: 'x', ok: true, result: undefined })
    expect(await running).toMatchObject({ ok: false, code: 'closed' })
    expect(signals[0]?.aborted).toBe(true)
  })

  it('cannot cancel a call another frame or another origin began', async () => {
    const w = world()
    grantRead(w)
    const signals: AbortSignal[] = []
    const ctx = ctxWith({ standards: { hasProvider: () => true, call: async (_c, signal) => { signals.push(signal); return await new Promise(() => {}) } } })
    const owner = frameFor(APP)
    const running = handleControlRequest(w.broker, owner, call('c1', height, 100), w.transport, undefined, ctx)
    await tick()

    for (const stranger of [frameFor(APP), frameFor(OTHER)]) {
      await handleControlRequest(w.broker, stranger, { id: 'x', method: 'use.cancel', payload: { requestId: 'c1' }, timeoutMs: 1_000 }, w.transport, undefined, ctx)
    }
    expect(signals[0]?.aborted).toBe(false)
    expect(await running).toMatchObject({ code: 'timeout' })
  })

  it('does not reach a dial: the two tables are apart', async () => {
    const w = world()
    const frame = frameFor(APP)
    const dial = w.transport.dials.begin(frame.senderFrame as object, APP, 'd1')
    await handleControlRequest(w.broker, frame, { id: 'x', method: 'use.cancel', payload: { requestId: 'd1' }, timeoutMs: 1_000 }, w.transport, undefined, ctxWith({}))
    expect(dial.signal.aborted).toBe(false)
  })

  it('is answered even when the control budget is spent, as net.cancel is', async () => {
    const w = world()
    const limiter = { ...createControlLimiter(Date.now), tryConsume: () => false }
    const response = await handleControlRequest(w.broker, frameFor(APP), { id: 'x', method: 'use.cancel', payload: { requestId: 'c1' }, timeoutMs: 1_000 }, w.transport, limiter, ctxWith({}))
    expect(response).toEqual({ id: 'x', ok: true, result: undefined })
  })

  it('rejects a payload without a string request id', async () => {
    const w = world()
    const response = await handleControlRequest(w.broker, frameFor(APP), { id: 'x', method: 'use.cancel', payload: { requestId: 7 }, timeoutMs: 1_000 }, w.transport, undefined, ctxWith({}))
    expect(response).toMatchObject({ ok: false, code: 'invalid' })
  })
})

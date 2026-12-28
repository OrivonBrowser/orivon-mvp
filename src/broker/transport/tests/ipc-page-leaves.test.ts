// A page that leaves ends every call it made that is still open. A call with no budget of the page's (`NO_BUDGET`), a wallet request or a code call to an
// Account that never answers, would otherwise hold its place, its sheet and the Account's question for ever, because no clock of the browser ends it and
// the page that asked is the one thing that does. "Leaves" is the document of the tab being replaced (a link, a script, a reload), the tab's process gone,
// or the tab closed; a hash change or a history push is the same document and ends nothing. Nothing here is a timer.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { RequestEnvelope } from '../../../contracts/ipc.js'
import { NO_BUDGET } from '../../../main/channels.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer, UseCtx } from '../../use-contracts.js'
import type { ControlCtx } from '../control-ctx.js'
import { handleControlRequest } from '../ipc.js'
import { APP, fakePortPair, fakeTransport, stubBroker } from './ipc.test-helpers.js'
import { leavingPage } from './page-sender.js'
import type { LeavingPage } from './page-sender.js'

const NET = 'BTC_NET_0_1'
const HOUR_MS = 60 * 60_000

/** A broker that grants `BTC_NET_0_1` to the app, whose `getBlockHeight` is a function with no deadline (as an Account's own functions may be). */
function world () {
  const module = moduleJson()
  module.functions.getBlockHeight.effect = 'account'
  delete module.functions.getBlockHeight.deadlineMs
  const ledger = new CodeGrantLedger({ now: Date.now })
  const real = createUseCapability({ ledger, standards: createStandardRegistry([module as StandardModule]), now: Date.now, canonical: (origin) => origin })
  real.grant(APP, real.plan(APP, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] } satisfies CodeGrantAnswer)
  return { broker: stubBroker([], { use: real }), transport: fakeTransport(fakePortPair().pair) }
}

const unbudgeted = (method: string, payload: unknown, id = 'n1'): RequestEnvelope<unknown> => ({ id, method, payload, timeoutMs: NO_BUDGET })
const height = { code: NET, fn: 'getBlockHeight', args: [] }

/** A router that holds each call it is given, and says what it was handed. */
function holdingRouter () {
  const signals: AbortSignal[] = []
  const ctx: UseCtx & { requestGrant: undefined } = { requestGrant: undefined, standards: { useRouter: { hasProvider: () => true, call: async (_call, signal) => { signals.push(signal); return await new Promise(() => {}) } } } }
  return { ctx, signals }
}

/** How a page leaves, by what the tab does. */
const ways: ReadonlyArray<readonly [string, (page: LeavingPage) => void]> = [
  ['its document is replaced by another (a link, a script or a reload)', (page) => { page.navigate() }],
  ['its process is killed while the tab stays', (page) => { page.crash() }],
  ['its tab is closed', (page) => { page.close() }]
]

afterEach(() => { vi.useRealTimers() })

describe('a use.call with no budget whose page leaves', () => {
  it.each(ways)('ends the signal the router is given, and the page is answered closed, when %s', async (_name, leave) => {
    vi.useFakeTimers()
    const w = world()
    const { ctx, signals } = holdingRouter()
    const page = leavingPage(APP)
    let response: unknown
    const running = handleControlRequest(w.broker, page.event, unbudgeted('use.call', height), w.transport, undefined, ctx).then((value) => { response = value })
    await vi.advanceTimersByTimeAsync(0)
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(6 * HOUR_MS)
    expect(signals[0]?.aborted, 'six hours with the page there, and nothing of the browser\'s ends it').toBe(false)
    leave(page)
    await running
    expect(signals[0]?.aborted, 'the page left, and the routed call was never told').toBe(true)
    expect(response).toMatchObject({ ok: false, code: 'closed' })
  })

  it('frees the places the calls held, so the page that comes back is not refused for them', async () => {
    const w = world()
    const { ctx } = holdingRouter()
    const page = leavingPage(APP)
    const held: Array<Promise<unknown>> = []
    for (let each = 0; each < USE_LIMITS.inFlightPerCode; each += 1) held.push(handleControlRequest(w.broker, page.event, unbudgeted('use.call', height, `p${String(each)}`), w.transport, undefined, ctx))
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    const refused = await handleControlRequest(w.broker, page.event, unbudgeted('use.call', height, 'over'), w.transport, undefined, ctx)
    expect(refused, 'every place of the code is held while the page is there').toMatchObject({ ok: false, code: 'limit' })

    page.navigate()
    const answers = await Promise.all(held)
    expect(answers.every((answer) => (answer as { code?: string }).code === 'closed')).toBe(true)

    const next = leavingPage(APP)
    const again = await handleControlRequest(w.broker, next.event, unbudgeted('use.call', height), w.transport, undefined, { ...ctx, standards: { useRouter: { hasProvider: () => true, call: async () => 7 } } })
    expect(again).toMatchObject({ ok: true, result: 7 })
  })

  it('is not ended by a hash change or a history push, which keep the document', async () => {
    const w = world()
    const { ctx, signals } = holdingRouter()
    const page = leavingPage(APP)
    let response: unknown
    void handleControlRequest(w.broker, page.event, unbudgeted('use.call', height), w.transport, undefined, ctx).then((value) => { response = value })
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    page.navigateInPage()
    page.navigateInPage()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(signals[0]?.aborted).toBe(false)
    expect(response).toBeUndefined()
  })

  it('is not ended by the document before it going, only by its own', async () => {
    const w = world()
    const { ctx, signals } = holdingRouter()
    const page = leavingPage(APP)
    page.navigate()
    void handleControlRequest(w.broker, page.event, unbudgeted('use.call', height), w.transport, undefined, ctx)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(signals[0]?.aborted).toBe(false)
    page.navigate()
    expect(signals[0]?.aborted).toBe(true)
  })

  it('does not reach a router for a tab that is already closed', async () => {
    const w = world()
    const { ctx, signals } = holdingRouter()
    const page = leavingPage(APP)
    page.close()
    const response = await handleControlRequest(w.broker, page.event, unbudgeted('use.call', height), w.transport, undefined, ctx)
    expect(response).toMatchObject({ ok: false, code: 'closed' })
    expect(signals).toHaveLength(0)
  })

  it('is ended by the page leaving whatever budget it sent, as a budget that has not run out is no reason to keep the work', async () => {
    const w = world()
    const { ctx, signals } = holdingRouter()
    const page = leavingPage(APP)
    const running = handleControlRequest(w.broker, page.event, { id: 'b1', method: 'use.call', payload: height, timeoutMs: 60_000 }, w.transport, undefined, ctx)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    page.navigate()
    expect(await running).toMatchObject({ ok: false, code: 'closed' })
    expect(signals[0]?.aborted).toBe(true)
  })
})

describe('a door call with no budget whose page leaves', () => {
  it.each(ways)('ends the `abandoned` its handler is given (which the handler hands to the Account\'s key read) when %s', async (_name, leave) => {
    vi.useFakeTimers()
    const w = world()
    let abandoned: AbortSignal | undefined
    const ctx = { requestGrant: undefined, compat: { doors: { request: async (_origin: string, _request: unknown, tools: { abandoned: AbortSignal }) => { abandoned = tools.abandoned; return await new Promise<never>(() => {}) } } } } as unknown as ControlCtx
    const page = leavingPage(APP)
    const running = handleControlRequest(w.broker, page.event, unbudgeted('door.request', { door: 'fixture', method: 'getAddresses', args: [] }), w.transport, undefined, ctx)
    await vi.advanceTimersByTimeAsync(0)
    expect(abandoned?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(6 * HOUR_MS)
    expect(abandoned?.aborted).toBe(false)
    leave(page)
    expect(abandoned?.aborted, 'the page left, and the work it started was never told').toBe(true)
    expect(await running).toMatchObject({ ok: false, code: 'closed' })
  })

  it('ends the call a handler made through its tools, which carries the same signal', async () => {
    const w = world()
    const { ctx: routing, signals } = holdingRouter()
    const ctx = {
      ...routing,
      compat: { doors: { request: async (_origin: string, _request: unknown, tools: { call: (code: string, fn: string, args: unknown[]) => Promise<unknown> }) => await tools.call(NET, 'getBlockHeight', []) } }
    } as unknown as ControlCtx
    const page = leavingPage(APP)
    const running = handleControlRequest(w.broker, page.event, unbudgeted('door.request', { door: 'fixture', method: 'getPublicKey', args: [] }), w.transport, undefined, ctx)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(signals).toHaveLength(1)
    page.navigate()
    expect(signals[0]?.aborted).toBe(true)
    expect(await running).toMatchObject({ ok: false, code: 'closed' })
  })
})

describe('the caller a door handler is handed', () => {
  it('names the document that asked: the same while the page stays, another after a reload, and never the tab\'s alone', async () => {
    const w = world()
    const seen: Array<{ id: unknown, document: unknown }> = []
    const ctx = { requestGrant: undefined, compat: { doors: { request: async (_origin: string, _request: unknown, tools: { caller: { id?: unknown, document?: unknown } }) => { seen.push({ id: tools.caller.id, document: tools.caller.document }); return { ok: true, result: null } } } } } as unknown as ControlCtx
    const page = leavingPage(APP)
    for (const id of ['a', 'b']) await handleControlRequest(w.broker, page.event, unbudgeted('door.request', { door: 'fixture', method: 'getPublicKey', args: [] }, id), w.transport, undefined, ctx)
    page.navigateInPage()
    await handleControlRequest(w.broker, page.event, unbudgeted('door.request', { door: 'fixture', method: 'getPublicKey', args: [] }, 'c'), w.transport, undefined, ctx)
    page.navigate()
    await handleControlRequest(w.broker, page.event, unbudgeted('door.request', { door: 'fixture', method: 'getPublicKey', args: [] }, 'd'), w.transport, undefined, ctx)

    expect(seen.map((each) => each.id)).toEqual([page.tab, page.tab, page.tab, page.tab])
    expect(seen[1]?.document).toBe(seen[0]?.document)
    expect(seen[2]?.document, 'a hash change is the same document').toBe(seen[0]?.document)
    expect(seen[3]?.document, 'a reload is another').not.toBe(seen[0]?.document)
    expect(seen[0]?.document).toBeDefined()
  })
})

describe('a use.request whose page leaves while the person has not answered', () => {
  it('ends the signal the question was asked with, so the question is withdrawn', async () => {
    const w = world()
    const ledger = new CodeGrantLedger({ now: Date.now })
    const real = createUseCapability({ ledger, standards: createStandardRegistry([moduleJson() as StandardModule]), now: Date.now, canonical: (origin) => origin })
    const broker = stubBroker([], { use: real })
    let abandoned: AbortSignal | undefined
    const ctx: UseCtx & { requestGrant: undefined } = { requestGrant: undefined, standards: { useRouter: { hasProvider: () => true, call: async () => 1 } }, askCodeGrant: async (_origin, _plan, _caller, signal) => { abandoned = signal; return await new Promise<CodeGrantAnswer>(() => {}) } }
    const page = leavingPage(APP)
    const running = handleControlRequest(broker, page.event, unbudgeted('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(abandoned?.aborted).toBe(false)
    page.navigate()
    expect(abandoned?.aborted).toBe(true)
    expect(await running).toMatchObject({ ok: false, code: 'closed' })
  })
})

describe('a dial whose page leaves', () => {
  it('is withdrawn, as the page\'s own net.cancel would withdraw it', async () => {
    let dialSignal: AbortSignal | undefined
    const broker = stubBroker([], { connect: async (_origin, options) => { dialSignal = options.signal; return await new Promise<never>(() => {}) } })
    const page = leavingPage(APP)
    const transport = fakeTransport(fakePortPair().pair)
    const running = handleControlRequest(broker, page.event, { id: 'd1', method: 'net.connect', payload: { host: 'example.com', port: 443 }, timeoutMs: 60_000 }, transport)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(dialSignal?.aborted).toBe(false)
    page.navigate()
    expect(dialSignal?.aborted).toBe(true)
    expect(await running).toMatchObject({ ok: false })
  })
})

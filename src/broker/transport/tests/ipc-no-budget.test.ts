// A request that carries no budget of the page's (NO_BUDGET): which methods may, what the broker still ends them by, and that no timer is armed
// for it. A page cannot lengthen a deadline by sending none: the function's own deadline is the module's and is applied whatever the envelope said.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RequestEnvelope } from '../../../contracts/ipc.js'
import { NO_BUDGET } from '../../../main/channels.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer, UseCall, UseCtx, UseRouter } from '../../use-contracts.js'
import { FILE_CALL_METHODS } from '../../../shared/file-turns.js'
import { mayCarryNoBudget } from '../control-methods.js'
import { handleControlRequest } from '../ipc.js'
import { isRequestEnvelope } from '../ipc-validation.js'
import { withTimeout } from '../with-timeout.js'
import { APP, fakePortPair, fakeTransport, frameFor, stubBroker } from './ipc.test-helpers.js'

const NET = 'BTC_NET_0_1'
const HOUR_MS = 60 * 60_000

function world (options: { deadlineMs?: number, noDeadline?: true } = {}) {
  const module = moduleJson()
  if (options.deadlineMs !== undefined) module.functions.getBlockHeight.deadlineMs = options.deadlineMs
  if (options.noDeadline === true) {
    module.functions.getBlockHeight.effect = 'account'
    delete module.functions.getBlockHeight.deadlineMs
  }
  const ledger = new CodeGrantLedger({ now: Date.now })
  const real = createUseCapability({ ledger, standards: createStandardRegistry([module as StandardModule]), now: Date.now, canonical: (origin) => origin })
  return { real, broker: stubBroker([], { use: real }), transport: fakeTransport(fakePortPair().pair) }
}

const allow = (groups: string[]): CodeGrantAnswer => ({ decision: 'remembered', groups: [{ code: NET, groups }] })
const unbudgeted = (method: string, payload: unknown): RequestEnvelope<unknown> => ({ id: 'n1', method, payload, timeoutMs: NO_BUDGET })
const height = { code: NET, fn: 'getBlockHeight', args: [] }
const ctxWith = (standards: UseRouter, parts: Partial<UseCtx> = {}): UseCtx & { requestGrant: undefined } => ({ requestGrant: undefined, ...parts, standards: { useRouter: standards } })

afterEach(() => { vi.useRealTimers() })

describe('the methods that may carry no budget', () => {
  it('are the ones that wait for a person or for a wallet, each ended by something the broker knows', () => {
    for (const method of ['use.request', 'use.call', 'pay.request', 'door.request']) expect(mayCarryNoBudget(method), method).toBe(true)
  })

  it('are every call on a file, which waits for its disk as long as that takes', () => {
    for (const method of FILE_CALL_METHODS) expect(mayCarryNoBudget(method), method).toBe(true)
  })

  it('are not a stream\'s open or read, a long poll, a dial, a file picker or a capability grant: each of those has a bound of its own to keep', () => {
    for (const method of ['use.stream', 'use.next', 'use.cancel', 'pay.status', 'door.wait', 'net.connect', 'net.connectSecure', 'net.lookup', 'net.cancel', 'fs.userSelected', 'fs.watchNext', 'app.requestGrant', 'app.nextOpenUrl', 'web.evaluate', 'trust.websiteScore', 'secrets.decrypt']) {
      expect(mayCarryNoBudget(method), method).toBe(false)
    }
  })
})

describe('the envelope', () => {
  it('accepts NO_BUDGET on a method that may carry none, and refuses it on every other', () => {
    expect(isRequestEnvelope({ id: 'a', method: 'use.call', payload: undefined, timeoutMs: NO_BUDGET })).toBe(true)
    expect(isRequestEnvelope({ id: 'a', method: 'door.request', payload: undefined, timeoutMs: NO_BUDGET })).toBe(true)
    for (const method of ['fs.userSelected', 'net.connect', 'use.stream', 'door.wait', 'app.requestGrant', 'not-a-method']) {
      expect(isRequestEnvelope({ id: 'a', method, payload: undefined, timeoutMs: NO_BUDGET }), method).toBe(false)
    }
  })

  it('still refuses a budget that is not a number a timer can hold, and an infinite one that is negative', () => {
    for (const timeoutMs of [Number.NaN, 0, -1, -Infinity, 2 ** 40, '1000', null, undefined]) {
      expect(isRequestEnvelope({ id: 'a', method: 'use.call', payload: undefined, timeoutMs }), String(timeoutMs)).toBe(false)
    }
  })

  it('answers invalid, and never reaches the broker, for a method that may carry none and was sent one', async () => {
    const w = world()
    const response = await handleControlRequest(w.broker, frameFor(APP), unbudgeted('fs.userSelected', {}), w.transport)
    expect(response).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('withTimeout', () => {
  it('arms no timer for NO_BUDGET, which a timer would read as zero, and settles with the work', async () => {
    vi.useFakeTimers()
    const settled: string[] = []
    let finish: (value: string) => void = () => {}
    const running = withTimeout(async () => await new Promise<string>((resolve) => { finish = resolve }), NO_BUDGET).then((value) => { settled.push(value) })
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(24 * HOUR_MS)
    expect(settled).toEqual([])
    finish('done')
    await running
    expect(settled).toEqual(['done'])
  })

  it('still ends a finite budget at its time, and says the page\'s side ended it', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const running = withTimeout(async (abandoned) => { signal = abandoned; return await new Promise<never>(() => {}) }, 500)
    const settled = running.then(() => 'answered', (error: { code: string }) => error.code)
    await vi.advanceTimersByTimeAsync(500)
    expect(await settled).toBe('timeout')
    expect(signal?.aborted).toBe(true)
  })
})

describe('use.call with no budget of the page\'s', () => {
  it('is still ended at the module\'s deadline for the function, whatever the page sent', async () => {
    vi.useFakeTimers()
    const w = world({ deadlineMs: 60_000 })
    w.real.grant(APP, w.real.plan(APP, [NET]), allow(['read']))
    const signals: AbortSignal[] = []
    const routed: UseCall[] = []
    const ctx = ctxWith({ hasProvider: () => true, call: async (call, signal) => { routed.push(call); signals.push(signal); return await new Promise(() => {}) } })
    let response: unknown
    const running = handleControlRequest(w.broker, frameFor(APP), unbudgeted('use.call', height), w.transport, undefined, ctx).then((value) => { response = value })

    await vi.advanceTimersByTimeAsync(59_000)
    expect(response, 'nothing ends it before the function\'s own time').toBeUndefined()
    await vi.advanceTimersByTimeAsync(1_500)
    await running
    expect(response).toMatchObject({ ok: false, code: 'timeout' })
    expect(signals[0]?.aborted).toBe(true)
    expect(routed[0]?.deadlineAt).not.toBe(Infinity)
  })

  it('lasts for as long as the Account takes when the function has no deadline, and is answered when it does', async () => {
    vi.useFakeTimers()
    const w = world({ noDeadline: true })
    w.real.grant(APP, w.real.plan(APP, [NET]), allow(['read']))
    let answer: (value: number) => void = () => {}
    const ctx = ctxWith({ hasProvider: () => true, call: async () => await new Promise<number>((resolve) => { answer = resolve }) })
    let response: unknown
    const running = handleControlRequest(w.broker, frameFor(APP), unbudgeted('use.call', height), w.transport, undefined, ctx).then((value) => { response = value })

    await vi.advanceTimersByTimeAsync(6 * HOUR_MS)
    expect(response, 'six hours passed and nothing ended it').toBeUndefined()
    answer(812_000)
    await running
    expect(response).toMatchObject({ ok: true, result: 812_000 })
  })

  it('is ended at once by the page withdrawing it, as a call with a budget is', async () => {
    const w = world({ noDeadline: true })
    w.real.grant(APP, w.real.plan(APP, [NET]), allow(['read']))
    const signals: AbortSignal[] = []
    const ctx = ctxWith({ hasProvider: () => true, call: async (_call, signal) => { signals.push(signal); return await new Promise(() => {}) } })
    const frame = frameFor(APP)
    const running = handleControlRequest(w.broker, frame, { ...unbudgeted('use.call', height), id: 'w1' }, w.transport, undefined, ctx)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    await handleControlRequest(w.broker, frame, { id: 'w2', method: 'use.cancel', payload: { requestId: 'w1' }, timeoutMs: 1_000 }, w.transport, undefined, ctx)

    expect(await running).toMatchObject({ ok: false, code: 'closed' })
    expect(signals[0]?.aborted).toBe(true)
  })
})

describe('use.request with no budget of the page\'s', () => {
  it('waits for the person\'s answer for as long as they take, and records it when it comes', async () => {
    vi.useFakeTimers()
    const w = world()
    let answer: (value: CodeGrantAnswer) => void = () => {}
    const ctx = ctxWith({ hasProvider: () => true, call: async () => 1 }, { askCodeGrant: async () => await new Promise<CodeGrantAnswer>((resolve) => { answer = resolve }) })
    let response: unknown
    const running = handleControlRequest(w.broker, frameFor(APP), unbudgeted('use.request', { codes: [NET] }), w.transport, undefined, ctx).then((value) => { response = value })

    await vi.advanceTimersByTimeAsync(3 * HOUR_MS)
    expect(response, 'the question was not cut').toBeUndefined()
    answer(allow(['read']))
    await running
    expect(response).toMatchObject({ ok: true, result: [{ code: NET }] })
  })
})

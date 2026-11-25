// compat.ethereum over the control channel: the shape checked before anything runs, the handler reached only through main's context,
// and the handler's reach limited to the sending origin's own question and calls. The wallet's mapping is main's (src/main/wallet/compat-ethereum.ts).

import { describe, expect, it, vi } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer, CodeGrantCaller, UseCall } from '../../use-contracts.js'
import { NO_BUDGET } from '../../../main/channels.js'
import { handleControlRequest } from '../ipc.js'
import type { CompatHandler, CompatTools, CompatWaiter, ControlCtx } from '../control-ctx.js'
import { dispatchCompat } from '../dispatch/compat.js'
import type { CompatControlMethod } from '../dispatch/compat.js'
import { APP, OTHER, envelope, fakePortPair, fakeTransport, frameFor, NO_FRAME, stubBroker, subframeFor } from './ipc.test-helpers.js'

function world () {
  const ledger = new CodeGrantLedger({ now: Date.now })
  const real = createUseCapability({ ledger, standards: createStandardRegistry(OFFICIAL_MODULES), now: Date.now, canonical: (origin) => origin })
  return { ledger, real, broker: stubBroker([], { use: real }), transport: fakeTransport(fakePortPair().pair) }
}

const allow = (code: string, groups: string[]): CodeGrantAnswer => ({ decision: 'remembered', groups: [{ code, groups }] })
const ethereum = (payload: unknown) => envelope('compat.ethereum', payload, 5_000)
const nostr = (payload: unknown) => envelope('compat.nostr', payload, 5_000)

function ctxWith (parts: Partial<ControlCtx> & { handler?: CompatHandler, nostrHandler?: CompatHandler, waiter?: CompatWaiter, routed?: (call: UseCall) => unknown } = {}): ControlCtx {
  const { handler, nostrHandler, waiter, routed, ...rest } = parts
  return {
    requestGrant: undefined,
    ...rest,
    ...(handler === undefined && nostrHandler === undefined && waiter === undefined ? {} : { compat: { ...(handler === undefined ? {} : { ethereum: handler }), ...(nostrHandler === undefined ? {} : { nostr: nostrHandler }), ...(waiter === undefined ? {} : { ethereumEvents: waiter }) } }),
    ...(routed === undefined ? {} : { standards: { useRouter: { hasProvider: () => true, call: async (call: UseCall) => routed(call) } } })
  }
}

describe('compat.ethereum shape', () => {
  it('refuses a payload that is not { method, params? } before any handler runs', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ handler: async () => { ran += 1; return { ok: true, result: null } } })
    const bad: unknown[] = [undefined, null, 'eth_chainId', ['eth_chainId'], {}, { method: '' }, { method: 7 }, { method: 'x'.repeat(65) }, { method: 'eth_chainId', params: 'a' }, { method: 'eth_chainId', params: null },
      { method: 'eth_chainId', origin: 'https://evil.example' }, { method: 'eth_chainId', params: { a: () => 1 } }, { method: 'eth_chainId', params: ['x'.repeat(300_000)] }]
    for (const payload of bad) {
      expect(await handleControlRequest(w.broker, frameFor(APP), ethereum(payload), w.transport, undefined, ctx), JSON.stringify(payload)?.slice(0, 60)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(ran).toBe(0)
  })

  it('answers unavailable when main has installed no Ethereum provider', async () => {
    const w = world()
    expect(await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'eth_chainId' }), w.transport, undefined, ctxWith())).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'eth_chainId' }), w.transport, undefined, undefined)).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('refuses a frame with no authenticated origin, and a document not attributed to its origin, before the handler', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ handler: async () => { ran += 1; return { ok: true, result: null } } })
    expect(await handleControlRequest(w.broker, NO_FRAME, ethereum({ method: 'eth_chainId' }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'denied' })
    expect(await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'eth_chainId' }), w.transport, undefined, ctx, undefined, () => false)).toMatchObject({ ok: false, code: 'denied' })
    expect(ran).toBe(0)
  })

  it('is not reachable as an extension\'s own page: only the use.* calls take that principal', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ handler: async () => { ran += 1; return { ok: true, result: null } } })
    const response = await handleControlRequest(w.broker, NO_FRAME, ethereum({ method: 'eth_chainId' }), w.transport, undefined, ctx, undefined, undefined, undefined, () => true)
    expect(response).toMatchObject({ ok: false, code: 'denied' })
    expect(ran).toBe(0)
  })
})

describe('the handler\'s reach', () => {
  it('is handed the origin of the sending frame and answers its reply as the result', async () => {
    const w = world()
    const seen: Array<{ origin: string, request: unknown }> = []
    const ctx = ctxWith({ handler: async (origin, request) => { seen.push({ origin, request }); return { ok: true, result: '0x1' } } })

    const response = await handleControlRequest(w.broker, frameFor(OTHER), ethereum({ method: 'eth_chainId', params: [] }), w.transport, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: true, result: { ok: true, result: '0x1' } })
    expect(seen).toEqual([{ origin: OTHER, request: { method: 'eth_chainId', params: [] } }])
  })

  it('answers an error reply of the shim as a result too, so its code reaches the page', async () => {
    const w = world()
    const ctx = ctxWith({ handler: async () => ({ ok: false, code: 4001, message: 'User rejected the request.' }) })
    expect(await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'eth_requestAccounts' }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: { ok: false, code: 4001 } })
  })

  it('reads what the origin holds from the ledger, exactly as asked', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, ['ETH_0_1']), allow('ETH_0_1', ['addresses']))
    const held: boolean[] = []
    const ctx = ctxWith({ handler: async (_origin, _request, tools) => { held.push(tools.holds('ETH_0_1', 'addresses'), tools.holds('ETH_0_1', 'sign'), tools.holds('ETH_NET_0_1', 'read')); return { ok: true, result: null } } })

    await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'x' }), w.transport, undefined, ctx)
    expect(held).toEqual([true, false, false])

    held.length = 0
    await handleControlRequest(w.broker, frameFor(OTHER), ethereum({ method: 'x' }), w.transport, undefined, ctx)
    expect(held).toEqual([false, false, false])
  })

  it('asks the ordinary code-grant question for the groups named, drawn for the sending origin, and records the answer', async () => {
    const w = world()
    const plans: Array<{ origin: string, codes: string[], groups: Record<string, string[]> }> = []
    const ctx = ctxWith({
      askCodeGrant: async (origin, plan) => {
        plans.push({ origin, codes: plan.codes.map((row) => row.code), groups: Object.fromEntries(plan.codes.map((row) => [row.code, row.groups.map((group) => group.id)])) })
        return allow('ETH_0_1', ['addresses'])
      },
      handler: async (_origin, _request, tools) => {
        await tools.ask(['ETH_0_1', 'ETH_NET_0_1_READONLY'], ['addresses', 'read'])
        return { ok: true, result: [tools.holds('ETH_0_1', 'addresses'), tools.holds('ETH_NET_0_1_READONLY', 'read')] }
      }
    })

    const response = await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'eth_requestAccounts' }), w.transport, undefined, ctx)

    expect(plans).toEqual([{ origin: APP, codes: ['ETH_0_1', 'ETH_NET_0_1_READONLY'], groups: { ETH_0_1: ['addresses'], ETH_NET_0_1_READONLY: ['read'] } }])
    expect(response).toMatchObject({ ok: true, result: { ok: true, result: [true, false] } })
  })

  it('lets a Not now through as the denial `use.request` gives, and asks nothing more of the visit', async () => {
    const w = world()
    let asked = 0
    const ctx = ctxWith({
      askCodeGrant: async () => { asked += 1; return { decision: 'not-now', groups: [] } },
      handler: async (_origin, _request, tools) => {
        const first = await tools.ask(['ETH_0_1'], ['addresses']).then(() => 'answered', (error: { code: string }) => error.code)
        const second = await tools.ask(['ETH_0_1'], ['addresses']).then(() => 'answered', (error: { code: string }) => error.code)
        return { ok: true, result: [first, second, tools.holds('ETH_0_1', 'addresses')] }
      }
    })

    const response = await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'eth_requestAccounts' }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ result: { result: ['denied', 'answered', false] } })
    expect(asked).toBe(1)
  })

  it('refuses a second question while the page\'s first is open, as use.request does', async () => {
    const w = world()
    let release: (answer: CodeGrantAnswer) => void = () => {}
    const open = new Promise<CodeGrantAnswer>((resolve) => { release = resolve })
    const outcomes: string[] = []
    const ctx = ctxWith({
      askCodeGrant: async () => await open,
      handler: async (_origin, _request, tools) => {
        const first = tools.ask(['ETH_0_1'], ['addresses'])
        await new Promise((resolve) => { setTimeout(resolve, 0) })
        outcomes.push(await tools.ask(['ETH_0_1'], ['addresses']).then(() => 'answered', (error: { code: string }) => error.code))
        release(allow('ETH_0_1', ['addresses']))
        await first
        return { ok: true, result: null }
      }
    })
    const frame = frameFor(APP)

    await handleControlRequest(w.broker, frame, ethereum({ method: 'x' }), w.transport, undefined, ctx)

    expect(outcomes).toEqual(['limit'])
  })

  it('holds the frame\'s question place for a notice: a use.request meanwhile gets limit, and a held place refuses the hold', async () => {
    const w = world()
    let close: () => void = () => {}
    let held: () => void = () => {}
    const ctx = ctxWith({
      askCodeGrant: async () => allow('ETH_0_1', ['addresses']),
      handler: async (_origin, _request, tools) => {
        held = tools.holdQuestion()
        await new Promise<void>((resolve) => { close = resolve })
        held()
        return { ok: true, result: null }
      }
    })
    const frame = frameFor(APP)
    const notice = handleControlRequest(w.broker, frame, ethereum({ method: 'x' }), w.transport, undefined, ctx)
    await new Promise((resolve) => { setTimeout(resolve, 0) })

    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ETH_0_1'] }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'limit' })
    close()
    await notice
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ETH_0_1'] }), w.transport, undefined, ctx)).toMatchObject({ ok: true })
  })

  it('refuses the hold with limit while a use.request question of the frame is open', async () => {
    const w = world()
    let answer: (a: CodeGrantAnswer) => void = () => {}
    const open = new Promise<CodeGrantAnswer>((resolve) => { answer = resolve })
    const outcomes: string[] = []
    const ctx = ctxWith({
      askCodeGrant: async () => await open,
      handler: async (_origin, _request, tools) => {
        try { tools.holdQuestion()() } catch (error) { outcomes.push((error as { code: string }).code) }
        return { ok: true, result: null }
      }
    })
    const frame = frameFor(APP)
    const asking = handleControlRequest(w.broker, frame, envelope('use.request', { codes: ['ETH_0_1'] }), w.transport, undefined, ctx)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    await handleControlRequest(w.broker, frame, ethereum({ method: 'x' }), w.transport, undefined, ctx)
    answer(allow('ETH_0_1', ['addresses']))
    await asking
    expect(outcomes).toEqual(['limit'])
  })

  it('does not cut a shim\'s question by any clock of the browser\'s: it waits for the person as long as they take, and for a request that sent no budget until they answer', async () => {
    vi.useFakeTimers()
    try {
      const w = world()
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      let answer: (value: CodeGrantAnswer) => void = () => {}
      const outcomes: string[] = []
      const ctx = ctxWith({
        askCodeGrant: async () => await new Promise<CodeGrantAnswer>((resolve) => { answer = resolve }),
        handler: async (_origin, _request, tools) => {
          await tools.ask(['ETH_0_1'], ['addresses']).then(() => outcomes.push('answered'), (error: { code: string }) => outcomes.push(error.code))
          return { ok: true, result: outcomes[0] ?? null }
        }
      })
      let response: unknown
      const running = handleControlRequest(w.broker, frameFor(APP), envelope('compat.ethereum', { method: 'x' }, NO_BUDGET), w.transport, undefined, ctx).then((value) => { response = value })
      await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
      expect(response, 'six hours passed and the question was still open').toBeUndefined()
      expect(timeout).not.toHaveBeenCalled()
      answer(allow('ETH_0_1', ['addresses']))
      await running
      expect(response).toMatchObject({ ok: true, result: { result: 'answered' } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('ends a shim\'s question when the page stops waiting, for a request that set a budget of its own, as a refusal of the browser and not a decline', async () => {
    const w = world()
    const ctx = ctxWith({
      askCodeGrant: async (_origin, _plan, _caller, signal) => await new Promise<CodeGrantAnswer>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) }),
      handler: async (_origin, _request, tools) => ({ ok: true, result: await tools.ask(['ETH_0_1'], ['addresses']).then(() => 'answered', (error: { code: string }) => error.code) })
    })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('compat.ethereum', { method: 'x' }, 30), w.transport, undefined, ctx)
    expect(response).toMatchObject({ ok: false, code: 'timeout' })
  })

  it('gives a notice the page\'s own end and no clock: its signal is the one the page stops waiting on, and nothing aborts it while the page waits', async () => {
    vi.useFakeTimers()
    try {
      const w = world()
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      let signal: AbortSignal | undefined
      const waiting = ctxWith({ handler: async (_origin, _request, tools) => { signal = tools.noticeSignal(); return await new Promise<never>(() => {}) } })
      void handleControlRequest(w.broker, frameFor(APP), envelope('compat.ethereum', { method: 'x' }, NO_BUDGET), w.transport, undefined, waiting)
      await vi.advanceTimersByTimeAsync(6 * 60 * 60_000)
      expect(signal?.aborted).toBe(false)
      expect(timeout).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
    let ended: AbortSignal | undefined
    const stopped = ctxWith({ handler: async (_origin, _request, tools) => { ended = tools.noticeSignal(); return await new Promise<never>(() => {}) } })
    const other = world()
    await handleControlRequest(other.broker, frameFor(APP), envelope('compat.ethereum', { method: 'x' }, 30), other.transport, undefined, stopped)
    expect(ended?.aborted).toBe(true)
  })

  const CONNECT_CODES = ['ETH_0_1', 'ETH_NET_0_1_READONLY']
  const CONNECT_GROUPS = ['addresses', 'read']

  it('remembers a notice as a Not now: the same marks, so the next ask of the visit draws nothing, for these codes and for others', async () => {
    const w = world()
    const asked: string[] = []
    const marks: boolean[] = []
    const ctx = (decline: boolean) => ctxWith({
      askCodeGrant: async (origin) => { asked.push(origin); return { decision: 'not-now', groups: [] } },
      handler: async (_origin, _request, tools) => {
        marks.push(tools.declined(CONNECT_CODES, CONNECT_GROUPS))
        if (decline) tools.decline(CONNECT_CODES, CONNECT_GROUPS)
        else await tools.ask(CONNECT_CODES, CONNECT_GROUPS).catch(() => {})
        marks.push(tools.declined(CONNECT_CODES, CONNECT_GROUPS), tools.declined(['ETH_0_1'], ['addresses']))
        return { ok: true, result: null }
      }
    })
    await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'x' }), w.transport, undefined, ctx(true))
    await handleControlRequest(w.broker, frameFor(OTHER), ethereum({ method: 'x' }), w.transport, undefined, ctx(false))
    expect(marks).toEqual([false, true, true, false, true, true])
    expect(asked).toEqual([OTHER])
    const afterNotice = w.real.plan(APP, ['ETH_0_1', 'IPFS_0_1'])
    const afterAnswer = w.real.plan(OTHER, ['ETH_0_1', 'IPFS_0_1'])
    expect(afterNotice).toEqual({ ...afterAnswer, origin: APP })
    expect(afterNotice.unasked).toBe(false)
  })

  it('records a notice\'s Not now only while the page is still on the origin, as an answer is', async () => {
    const w = world()
    const frame = frameFor(APP)
    const ctx = ctxWith({
      handler: async (_origin, _request, tools) => {
        ;(frame.sender as { isDestroyed: () => boolean }).isDestroyed = () => true
        tools.decline(CONNECT_CODES, CONNECT_GROUPS)
        return { ok: true, result: null }
      }
    })
    await handleControlRequest(w.broker, frame, ethereum({ method: 'x' }), w.transport, undefined, ctx)
    expect(w.real.plan(APP, CONNECT_CODES, CONNECT_GROUPS).unasked).toBe(true)
  })

  it('does not call a request declined when what it asks is granted in full, or was never asked', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, CONNECT_CODES, CONNECT_GROUPS), { decision: 'remembered', groups: [{ code: 'ETH_0_1', groups: ['addresses'] }, { code: 'ETH_NET_0_1_READONLY', groups: ['read'] }] })
    const seen: boolean[] = []
    const ctx = ctxWith({ handler: async (_origin, _request, tools) => { seen.push(tools.declined(CONNECT_CODES, CONNECT_GROUPS)); return { ok: true, result: null } } })
    await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'x' }), w.transport, undefined, ctx)
    await handleControlRequest(w.broker, frameFor(OTHER), ethereum({ method: 'x' }), w.transport, undefined, ctx)
    expect(seen).toEqual([false, false])
  })

  it('calls a function of a granted code as the origin and refuses one it was not granted, without reaching the router', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, ['ETH_0_1']), allow('ETH_0_1', ['addresses']))
    const routed: UseCall[] = []
    const ctx = ctxWith({
      routed: (call) => { routed.push(call); return ['0x9858EfFD232B4033E47d90003D41EC34EcaEda94'] },
      handler: async (_origin, _request, tools) => {
        const granted = await tools.call('ETH_0_1', 'getAddresses', [])
        const refused = await tools.call('ETH_0_1', 'signMessage', [new Uint8Array([1])]).then(() => 'answered', (error: { code: string }) => error.code)
        return { ok: true, result: [granted, refused] }
      }
    })

    const response = await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'x' }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ result: { result: [['0x9858EfFD232B4033E47d90003D41EC34EcaEda94'], 'denied'] } })
    expect(routed).toHaveLength(1)
    expect(routed[0]).toMatchObject({ caller: APP, code: 'ETH_0_1', fn: 'getAddresses', depth: 1 })
  })

  it('asks the held question at a call whose grant is already held, answers denied on a no and takes the group back, and does not ask again about what its own question just allowed', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, ['ETH_0_1']), allow('ETH_0_1', ['addresses', 'sign']), { givenUnder: 'checked' })
    const asked: Array<{ codes: readonly string[], groups: readonly string[] | undefined, justGranted: unknown }> = []
    let answer = false
    const heldUse = {
      needed: () => true,
      ask: async (_origin: string, codes: readonly string[], groups: readonly string[] | undefined, _caller: unknown, _signal: AbortSignal, justGranted?: unknown) => {
        asked.push({ codes, groups, justGranted })
        if (!answer) w.real.revoke(APP, 'ETH_0_1', 'sign')
        return { refused: !answer, takenBack: answer ? [] : ['ETH_0_1'] }
      }
    }
    const ctx = ctxWith({
      routed: () => 'signed',
      handler: async (_origin, _request, tools) => ({ ok: true, result: await tools.call('ETH_0_1', 'signMessage', [new Uint8Array([1])]).then(() => 'answered', (error: { code: string }) => error.code) })
    })
    const response = await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'x' }), w.transport, undefined, { ...ctx, heldUse })

    expect(response).toMatchObject({ result: { result: 'denied' } })
    expect(asked).toEqual([{ codes: ['ETH_0_1'], groups: undefined, justGranted: [] }])
    expect(w.real.granted(APP).map((grant) => grant.group)).toEqual(['addresses'])

    answer = true
    asked.length = 0
    const fresh = world()
    const withAsk = ctxWith({
      routed: () => 'signed',
      // Another tab of the site grants a group while this question is open: not this question's answer, so still asked about.
      askCodeGrant: async () => {
        fresh.real.grant(APP, fresh.real.plan(APP, ['ETH_0_1'], ['addresses']), allow('ETH_0_1', ['addresses']), { givenUnder: 'checked' })
        return allow('ETH_0_1', ['sign'])
      },
      handler: async (_origin, _request, tools) => {
        await tools.ask(['ETH_0_1'], ['sign'])
        return { ok: true, result: await tools.call('ETH_0_1', 'signMessage', [new Uint8Array([1])]) }
      }
    })
    await handleControlRequest(fresh.broker, frameFor(APP), ethereum({ method: 'x' }), fresh.transport, undefined, { ...withAsk, heldUse })
    expect(asked.at(-1)?.justGranted).toEqual([{ code: 'ETH_0_1', groups: ['sign'] }])
  })

  it('revokes a group of the origin\'s own rows and no one else\'s', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, ['ETH_0_1']), allow('ETH_0_1', ['addresses', 'sign']))
    w.real.grant(OTHER, w.real.plan(OTHER, ['ETH_0_1']), allow('ETH_0_1', ['addresses']))
    const ctx = ctxWith({ handler: async (_origin, _request, tools) => ({ ok: true, result: [tools.revoke('ETH_0_1', 'sign'), tools.revoke('ETH_0_1', 'sign')] }) })

    const response = await handleControlRequest(w.broker, frameFor(APP), ethereum({ method: 'x' }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ result: { result: [true, false] } })
    expect(w.real.granted(APP).map((grant) => grant.group)).toEqual(['addresses'])
    expect(w.real.granted(OTHER).map((grant) => grant.group)).toEqual(['addresses'])
  })

  it('tells the handler when the page stops waiting, through the signal of the request\'s own budget', async () => {
    const w = world()
    let signal: AbortSignal | undefined
    const ctx = ctxWith({ handler: async (_origin, _request, tools: CompatTools) => { signal = tools.abandoned; return await new Promise<never>(() => {}) } })

    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('compat.ethereum', { method: 'x' }, 30), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: false, code: 'timeout' })
    expect(signal?.aborted).toBe(true)
  })

  it('names the caller as the tab, from the sending WebContents', async () => {
    const w = world()
    const frame = frameFor(APP)
    let caller: CodeGrantCaller | undefined
    const ctx = ctxWith({ handler: async (_origin, _request, tools) => { caller = tools.caller; return { ok: true, result: null } } })

    await handleControlRequest(w.broker, frame, ethereum({ method: 'x' }), w.transport, undefined, ctx)

    expect(caller?.id).toBe(frame.sender)
    expect(caller?.stillOn(APP)).toBe(true)
    expect(caller?.stillOn(OTHER)).toBe(false)
  })
})

describe('compat.nostr', () => {
  it('refuses a payload that is not { method, params? } before the handler runs, and answers unavailable when main has installed no Nostr provider', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ nostrHandler: async () => { ran += 1; return { ok: true, result: null } } })
    for (const payload of [undefined, null, 'getPublicKey', [], {}, { method: '' }, { method: 'getPublicKey', params: 'a' }, { method: 'getPublicKey', origin: 'https://evil.example' }, { method: 'signEvent', params: [{ content: 'x'.repeat(300_000) }] }]) {
      expect(await handleControlRequest(w.broker, frameFor(APP), nostr(payload), w.transport, undefined, ctx), JSON.stringify(payload)?.slice(0, 60)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(ran).toBe(0)
    expect(await handleControlRequest(w.broker, frameFor(APP), nostr({ method: 'getPublicKey' }), w.transport, undefined, ctxWith())).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('refuses a frame with no authenticated origin before the handler, and is not reachable as an extension\'s own page', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ nostrHandler: async () => { ran += 1; return { ok: true, result: null } } })
    expect(await handleControlRequest(w.broker, NO_FRAME, nostr({ method: 'getPublicKey' }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'denied' })
    expect(await handleControlRequest(w.broker, NO_FRAME, nostr({ method: 'getPublicKey' }), w.transport, undefined, ctx, undefined, undefined, undefined, () => true)).toMatchObject({ ok: false, code: 'denied' })
    expect(ran).toBe(0)
  })

  it('reaches the Nostr handler alone, with the origin of the sending frame, and hands its code words to the page as a result', async () => {
    const w = world()
    const seen: Array<{ origin: string, request: unknown }> = []
    let ethereumRan = 0
    const ctx = ctxWith({
      handler: async () => { ethereumRan += 1; return { ok: true, result: null } },
      nostrHandler: async (origin, request) => { seen.push({ origin, request }); return { ok: false, code: 'denied', message: 'User rejected the request.' } }
    })

    const response = await handleControlRequest(w.broker, frameFor(OTHER), nostr({ method: 'signEvent', params: [{ kind: 1 }] }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: true, result: { ok: false, code: 'denied', message: 'User rejected the request.' } })
    expect(seen).toEqual([{ origin: OTHER, request: { method: 'signEvent', params: [{ kind: 1 }] } }])
    expect(ethereumRan).toBe(0)
  })

  it('does not let the Ethereum handler answer a Nostr request', async () => {
    const w = world()
    const ctx = ctxWith({ handler: async () => ({ ok: true, result: 'wrong' }) })
    expect(await handleControlRequest(w.broker, frameFor(APP), nostr({ method: 'getPublicKey' }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('asks for NOSTR_0_1 under the sending origin and records the groups the person gave', async () => {
    const w = world()
    const plans: Array<{ origin: string, groups: string[] }> = []
    const ctx = ctxWith({
      askCodeGrant: async (origin, plan) => { plans.push({ origin, groups: plan.codes.flatMap((row) => row.groups.map((group) => group.id)) }); return allow('NOSTR_0_1', ['public-key', 'sign']) },
      nostrHandler: async (_origin, _request, tools) => {
        await tools.ask(['NOSTR_0_1'], ['public-key', 'sign'])
        return { ok: true, result: [tools.holds('NOSTR_0_1', 'public-key'), tools.holds('NOSTR_0_1', 'sign'), tools.holds('NOSTR_0_1', 'encrypt')] }
      }
    })

    const response = await handleControlRequest(w.broker, frameFor(APP), nostr({ method: 'getPublicKey' }), w.transport, undefined, ctx)

    expect(plans).toEqual([{ origin: APP, groups: ['public-key', 'sign'] }])
    expect(response).toMatchObject({ result: { ok: true, result: [true, true, false] } })
  })
})

const awaitEvent = (payload?: unknown, timeoutMs = 30_000) => envelope('compat.awaitEvent', payload, timeoutMs)

describe('compat.awaitEvent', () => {
  it('takes no payload: anything the page puts in it makes the call invalid before the waiter runs', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ waiter: async () => { ran += 1; return null } })
    for (const payload of [null, {}, [], 'x', 7, { origin: 'https://evil.example' }]) {
      expect(await handleControlRequest(w.broker, frameFor(APP), awaitEvent(payload), w.transport, undefined, ctx), JSON.stringify(payload)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(ran).toBe(0)
  })

  it('answers unavailable when main has installed no events', async () => {
    const w = world()
    expect(await handleControlRequest(w.broker, frameFor(APP), awaitEvent(), w.transport, undefined, ctxWith())).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await handleControlRequest(w.broker, frameFor(APP), awaitEvent(), w.transport, undefined, ctxWith({ handler: async () => ({ ok: true, result: null }) }))).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('hands the waiter the origin of the sending frame, the frame itself and the tab, and answers its events as the result, or null for none', async () => {
    const w = world()
    const frame = frameFor(OTHER)
    const seen: Array<{ origin: string, frame: object | null, tab: unknown }> = []
    let answer: readonly { name: string, value: unknown }[] | null = [{ name: 'accountsChanged', value: [] }]
    const ctx = ctxWith({ waiter: async (origin, wait, tools) => { seen.push({ origin, frame: wait.frame, tab: tools.caller.id }); return answer } })

    expect(await handleControlRequest(w.broker, frame, awaitEvent(), w.transport, undefined, ctx)).toEqual({ id: 'req-1', ok: true, result: [{ name: 'accountsChanged', value: [] }] })
    answer = null
    expect(await handleControlRequest(w.broker, frame, awaitEvent(), w.transport, undefined, ctx)).toEqual({ id: 'req-1', ok: true, result: null })
    expect(seen).toEqual([{ origin: OTHER, frame: frame.senderFrame, tab: frame.sender }, { origin: OTHER, frame: frame.senderFrame, tab: frame.sender }])
  })

  it('refuses a frame with no authenticated origin before the waiter, and draws on the control bucket like any other call', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ waiter: async () => { ran += 1; return null } })
    expect(await handleControlRequest(w.broker, NO_FRAME, awaitEvent(), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'denied' })
    const spent: string[] = []
    const limiter = { tryConsume: (origin: string) => { spent.push(origin); return false } }
    expect(await handleControlRequest(w.broker, frameFor(APP), awaitEvent(), w.transport, limiter, ctx)).toMatchObject({ ok: false, code: 'limit' })
    expect(spent).toEqual([APP])
    expect(ran).toBe(0)
  })

  it('leaves the length of the wait to main: a budget of two billion milliseconds from a hostile renderer does not hold the waiter, and the signal still tells it when the page stops waiting', async () => {
    const w = world()
    const signals: AbortSignal[] = []
    const ctx = ctxWith({ waiter: async (_origin, _wait, tools) => { signals.push(tools.abandoned); return null } })

    expect(await handleControlRequest(w.broker, frameFor(APP), awaitEvent(undefined, 2_147_483_647), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: null })
    expect(signals).toHaveLength(1)

    const slow = ctxWith({ waiter: async (_origin, _wait, tools) => { signals.push(tools.abandoned); return await new Promise<never>(() => {}) } })
    expect(await handleControlRequest(w.broker, frameFor(APP), awaitEvent(undefined, 30), w.transport, undefined, slow)).toMatchObject({ ok: false, code: 'timeout' })
    expect(signals[1]?.aborted).toBe(true)
  })

  it('hands a subframe\'s wait to the waiter with that subframe\'s own frame, so main can tell it is not the tab\'s top frame', async () => {
    const w = world()
    const frame = subframeFor(APP)
    let seen: object | null | undefined
    const ctx = ctxWith({ waiter: async (_origin, wait) => { seen = wait.frame; return null } })
    await handleControlRequest(w.broker, frame, awaitEvent(), w.transport, undefined, ctx)
    expect(seen).toBe(frame.senderFrame)
    expect(seen).not.toBe(frame.sender.mainFrame)
  })

  it('is not reachable as an extension\'s own page', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ waiter: async () => { ran += 1; return null } })
    expect(await handleControlRequest(w.broker, NO_FRAME, awaitEvent(), w.transport, undefined, ctx, undefined, undefined, undefined, () => true)).toMatchObject({ ok: false, code: 'denied' })
    expect(ran).toBe(0)
  })
})

describe('dispatchCompat fails closed on an unrouted method', () => {
  it('throws internal rather than resolving undefined', async () => {
    const w = world()
    await expect(dispatchCompat(w.broker, APP, 'nonexistent.method' as unknown as CompatControlMethod, {}, undefined, frameFor(APP), new AbortController().signal))
      .rejects.toMatchObject({ code: 'internal' })
  })
})

// use.request asks again about a code a site was given while its files were checked, when the page using it came over plain HTTP: the
// broker half. What counts as plain HTTP, and which grants the person is asked about, is main's (`src/main/verifier/tests/held-use.test.ts`);
// here a stand-in answers, and the request is held to its place, its refusals and its decline.

import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantCaller, HeldUse, HeldUseAnswer, UseCtx } from '../../use-contracts.js'
import { handleControlRequest } from '../ipc.js'
import { APP, envelope, fakePortPair, fakeTransport, frameFor, stubBroker } from './ipc.test-helpers.js'
import type { BrokerCall } from './ipc.test-helpers.js'

const NET = 'BTC_NET_0_1'
const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }
const providers = { hasProvider: () => true, call: async () => 1 }

function world () {
  const calls: BrokerCall[] = []
  const ledger = new CodeGrantLedger({ now: Date.now })
  const real = createUseCapability({ ledger, standards: createStandardRegistry([moduleJson() as StandardModule]), now: Date.now, canonical: (origin) => origin })
  const broker = stubBroker(calls, { use: real })
  const transport = fakeTransport(fakePortPair().pair)
  real.grant(APP, real.plan(APP, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read', 'broadcast'] }] }, { givenUnder: 'checked' })
  return { ledger, real, broker, transport }
}

const ctxWith = (heldUse: HeldUse): UseCtx & { requestGrant: undefined } => ({ requestGrant: undefined, heldUse, standards: { useRouter: providers } })
const handle = (code: string): unknown => ({ code, functions: ['getBlockHeight', 'getUTXOs', 'broadcastTransaction'] })
const deferred = <T>(): { promise: Promise<T>, resolve: (value: T) => void } => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const kept: HeldUseAnswer = { refused: false, takenBack: [] }
/** What a refusal does to the ledger: the grants asked about are gone. */
const takeBack = (w: ReturnType<typeof world>, ...groups: string[]): void => { for (const group of groups) w.real.revoke(APP, NET, group) }

describe('use.request and a code a page that came over plain HTTP is about to use', () => {
  it('asks nothing when nothing is held, and takes no question place for it', async () => {
    const w = world()
    const frame = frameFor(APP)
    let asked = 0
    const ctx = ctxWith({ needed: () => false, ask: async () => { asked += 1; return kept } })
    const both = await Promise.all([
      handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx),
      handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    ])
    expect(both).toEqual([{ id: 'req-1', ok: true, result: [handle(NET)] }, { id: 'req-1', ok: true, result: [handle(NET)] }])
    expect(asked).toBe(0)
  })

  it('asks before the handle is built, naming the codes and groups the page asked for and the page that asked, and answers the handle once the person let it stand', async () => {
    const w = world()
    const event = frameFor(APP)
    const seen: Array<{ origin: string, codes: readonly string[], groups: readonly string[] | undefined, caller: CodeGrantCaller }> = []
    const order: string[] = []
    const ctx = ctxWith({
      needed: (origin, caller, codes, groups) => { order.push('needed'); seen.push({ origin, codes, groups, caller }); return true },
      ask: async (origin, codes, groups, caller) => { order.push('ask'); seen.push({ origin, codes, groups, caller }); return kept }
    })
    const response = await handleControlRequest(w.broker, event, envelope('use.request', { codes: [NET], groups: ['read'] }), w.transport, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    expect(order).toEqual(['needed', 'ask'])
    expect(seen.map(({ origin, codes, groups }) => ({ origin, codes, groups }))).toEqual([{ origin: APP, codes: [NET], groups: ['read'] }, { origin: APP, codes: [NET], groups: ['read'] }])
    expect(seen[1]?.caller.stillOn(APP)).toBe(true)
    expect(seen[1]?.caller.contents?.()).toBe(event.sender)
  })

  it('answers denied when the person refused, takes the code off the visit, and answers it null afterwards without a question', async () => {
    const w = world()
    const frame = frameFor(APP)
    let asked = 0
    const ctx = ctxWith({
      needed: () => w.real.granted(APP).length > 0,
      ask: async () => { asked += 1; takeBack(w, 'read', 'broadcast'); return { refused: true, takenBack: [NET] } }
    })
    const first = await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(first).toEqual({ id: 'req-1', ok: false, code: 'denied', message: expect.any(String) })
    expect(first).not.toHaveProperty('platformCode')
    expect(w.real.plan(APP, [NET]).codes[0]?.declined, 'the code is not asked about again this visit').toBe(true)
    expect(w.real.plan(APP, [NET]).unasked).toBe(false)

    const again = await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(again).toMatchObject({ ok: true, result: [null] })
    expect(asked, 'the repeat asked nothing').toBe(1)
  })

  it('answers null for a code whose last group a switch took back, and keeps the code off the visit', async () => {
    const w = world()
    const ctx = ctxWith({ needed: () => true, ask: async () => { takeBack(w, 'read', 'broadcast'); return { refused: false, takenBack: [NET] } } })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(response).toMatchObject({ ok: true, result: [null] })
    expect(w.real.plan(APP, [NET]).codes[0]?.declined).toBe(true)
  })

  it('answers the handle of what is left when a switch took back one group of a code, and does not decline the code', async () => {
    const w = world()
    const ctx = ctxWith({ needed: () => true, ask: async () => { takeBack(w, 'broadcast'); return { refused: false, takenBack: [NET] } } })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)

    expect(response).toEqual({ id: 'req-1', ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    expect(w.real.plan(APP, [NET]).codes[0]?.declined).toBe(false)
  })

  it('holds the frame to one question while it is open: a second request is limit, and the place is free again once it is answered', async () => {
    const w = world()
    const frame = frameFor(APP)
    const open = deferred<HeldUseAnswer>()
    let asked = 0
    const ctx = ctxWith({ needed: () => true, ask: async () => { asked += 1; return await open.promise } })
    const first = handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    await tick()
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'limit' })
    expect(asked).toBe(1)
    open.resolve(kept)
    expect(await first).toMatchObject({ ok: true, result: [{ code: NET }] })
    expect(await handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, { ...ctx, heldUse: { needed: () => false, ask: async () => kept } })).toMatchObject({ ok: true })
  })

  it('answers closed, and changes nothing, when the page left while the question was open', async () => {
    const w = world()
    const event = frameFor(APP)
    const frame = event.senderFrame as { origin: string, url: string }
    const ctx = ctxWith({ needed: () => true, ask: async () => { frame.origin = 'https://other.example'; frame.url = 'https://other.example/index.html'; return { refused: true, takenBack: [NET] } } })
    const response = await handleControlRequest(w.broker, event, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(response).toMatchObject({ ok: false, code: 'closed' })
    expect(w.real.plan(APP, [NET]).codes[0]?.declined, 'a page that left was not the one refused').toBe(false)
  })

  it('answers unavailable for a failure that is not the question\'s own, and closed for the one that is', async () => {
    const w = world()
    const broken = ctxWith({ needed: () => true, ask: async () => { throw new Error('window closed') } })
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, broken)).toMatchObject({ ok: false, code: 'unavailable' })
    const withdrawn = ctxWith({ needed: () => true, ask: async () => { const { fail } = await import('../../errors.js'); throw fail('closed', 'the question was withdrawn') } })
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, withdrawn)).toMatchObject({ ok: false, code: 'closed' })
  })
})

// compat.bitcoin over the control channel: the same shape rule as compat.ethereum with the room a base64 PSBT needs, and a handler of its own
// that the other shim's handler never answers for. The wallet's mapping is main's (src/main/wallet/compat-bitcoin.ts).

import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { handleControlRequest } from '../ipc.js'
import type { CompatHandler, ControlCtx } from '../control-ctx.js'
import { APP, envelope, fakePortPair, fakeTransport, frameFor, NO_FRAME, stubBroker } from './ipc.test-helpers.js'

function world () {
  const ledger = new CodeGrantLedger({ now: Date.now })
  const real = createUseCapability({ ledger, standards: createStandardRegistry(OFFICIAL_MODULES), now: Date.now, canonical: (origin) => origin })
  return { broker: stubBroker([], { use: real }), transport: fakeTransport(fakePortPair().pair) }
}

const bitcoin = (payload: unknown) => envelope('compat.bitcoin', payload, 5_000)
const ctxWith = (compat: { bitcoin?: CompatHandler, ethereum?: CompatHandler }): ControlCtx => ({ requestGrant: undefined, compat })
const answer: CompatHandler = async () => ({ ok: true, result: 'ok' })

describe('compat.bitcoin shape', () => {
  it('refuses a payload that is not { method, params? } before any handler runs', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ bitcoin: async () => { ran += 1; return { ok: true, result: null } } })
    const bad: unknown[] = [undefined, null, 'getInfo', ['getInfo'], {}, { method: '' }, { method: 7 }, { method: 'x'.repeat(65) }, { method: 'getInfo', params: 'a' }, { method: 'getInfo', params: null },
      { method: 'getInfo', origin: 'https://evil.example' }, { method: 'getInfo', params: { a: () => 1 } }, { method: 'signPsbt', params: { psbt: 'A'.repeat(360_001) } }]
    for (const payload of bad) {
      expect(await handleControlRequest(w.broker, frameFor(APP), bitcoin(payload), w.transport, undefined, ctx), JSON.stringify(payload)?.slice(0, 60)).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(ran).toBe(0)
  })

  it('takes the largest PSBT the wallet reads as base64, which compat.ethereum\'s limit would refuse', async () => {
    const w = world()
    const seen: unknown[] = []
    const ctx = ctxWith({ bitcoin: async (_origin, request) => { seen.push(request); return { ok: true, result: null } }, ethereum: answer })
    const psbt = 'A'.repeat(349_528)
    expect(await handleControlRequest(w.broker, frameFor(APP), bitcoin({ method: 'signPsbt', params: { psbt } }), w.transport, undefined, ctx)).toMatchObject({ ok: true })
    expect(seen).toHaveLength(1)
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('compat.ethereum', { method: 'x', params: { psbt } }, 5_000), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('answers unavailable when main has installed no Bitcoin provider, even with an Ethereum one', async () => {
    const w = world()
    expect(await handleControlRequest(w.broker, frameFor(APP), bitcoin({ method: 'getInfo' }), w.transport, undefined, ctxWith({ ethereum: answer }))).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await handleControlRequest(w.broker, frameFor(APP), bitcoin({ method: 'getInfo' }), w.transport, undefined, undefined)).toMatchObject({ ok: false, code: 'unavailable' })
  })

  it('refuses a frame with no authenticated origin, and a document not attributed to its origin, before the handler', async () => {
    const w = world()
    let ran = 0
    const ctx = ctxWith({ bitcoin: async () => { ran += 1; return { ok: true, result: null } } })
    expect(await handleControlRequest(w.broker, NO_FRAME, bitcoin({ method: 'getInfo' }), w.transport, undefined, ctx)).toMatchObject({ ok: false, code: 'denied' })
    expect(await handleControlRequest(w.broker, frameFor(APP), bitcoin({ method: 'getInfo' }), w.transport, undefined, ctx, undefined, () => false)).toMatchObject({ ok: false, code: 'denied' })
    expect(ran).toBe(0)
  })
})

describe('the handler of each shim', () => {
  it('answers a Bitcoin request from the Bitcoin handler only, and an Ethereum request from the Ethereum one', async () => {
    const w = world()
    const ctx = ctxWith({ bitcoin: async () => ({ ok: true, result: 'bitcoin' }), ethereum: async () => ({ ok: true, result: 'ethereum' }) })
    expect(await handleControlRequest(w.broker, frameFor(APP), bitcoin({ method: 'x' }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: { result: 'bitcoin' } })
    expect(await handleControlRequest(w.broker, frameFor(APP), envelope('compat.ethereum', { method: 'x' }, 5_000), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: { result: 'ethereum' } })
  })

  it('is handed the origin of the sending frame, and the reply carries its own error code as a result', async () => {
    const w = world()
    const seen: string[] = []
    const ctx = ctxWith({ bitcoin: async (origin) => { seen.push(origin); return { ok: false, code: -32000, message: 'User rejected the request.' } } })
    expect(await handleControlRequest(w.broker, frameFor(APP), bitcoin({ method: 'getAddresses', params: { purposes: ['payment'] } }), w.transport, undefined, ctx)).toMatchObject({ ok: true, result: { ok: false, code: -32000 } })
    expect(seen).toEqual([APP])
  })

  it('tells the handler when the page stops waiting, through the signal of the request\'s own budget', async () => {
    const w = world()
    let aborted: AbortSignal | undefined
    const ctx = ctxWith({ bitcoin: async (_origin, _request, tools) => { aborted = tools.abandoned; return await new Promise<never>(() => {}) } })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('compat.bitcoin', { method: 'x' }, 30), w.transport, undefined, ctx)
    expect(response).toMatchObject({ ok: false, code: 'timeout' })
    expect(aborted?.aborted).toBe(true)
  })
})

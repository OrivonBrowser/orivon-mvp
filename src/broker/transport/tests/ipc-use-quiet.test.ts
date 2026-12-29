// use.request with `ask: false` answers from what the site already holds and opens no question: the first half of a compatibility layer
// that must not draw a sheet before the person's click. A code nobody has been asked about, one the person declined, and one whose held grant
// would be asked about again are each null; a grant held is the handle `orivon.use` would give.

import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import type { CodeGrantAnswer, UseCtx } from '../../use-contracts.js'
import { handleControlRequest } from '../ipc.js'
import { APP, envelope, fakePortPair, fakeTransport, frameFor, stubBroker } from './ipc.test-helpers.js'

const NET = 'BTC_NET_0_1'
const providers = { hasProvider: () => true, call: async () => 1 }
const handle = { code: NET, functions: ['getBlockHeight', 'getUTXOs'] }

function world () {
  const ledger = new CodeGrantLedger({ now: Date.now })
  const real = createUseCapability({ ledger, standards: createStandardRegistry([moduleJson() as StandardModule]), now: Date.now, canonical: (origin) => origin })
  return { real, broker: stubBroker([], { use: real }), transport: fakeTransport(fakePortPair().pair) }
}

function ctxOf (parts: Partial<UseCtx>): UseCtx & { requestGrant: undefined, questions: number } {
  const state = { questions: 0 }
  return {
    requestGrant: undefined,
    standards: { useRouter: providers },
    askCodeGrant: async (): Promise<CodeGrantAnswer> => { state.questions += 1; return { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] } },
    ...parts,
    get questions () { return state.questions }
  }
}

const quiet = { codes: [NET], ask: false }

describe('use.request with ask false', () => {
  it('answers null for a code nobody has been asked about, and opens no question', async () => {
    const w = world()
    const ctx = ctxOf({})
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', quiet), w.transport, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: true, result: [null] })
    expect(ctx.questions).toBe(0)
    expect(w.real.plan(APP, [NET]).unasked, 'the code is still unasked: nothing was recorded').toBe(true)
  })

  it('answers the handle of a group the site holds, with no question', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] })
    const ctx = ctxOf({})
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { ...quiet, groups: ['read'] }), w.transport, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: true, result: [handle] })
    expect(ctx.questions).toBe(0)
  })

  it('answers null for a code the person declined, and records nothing more', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, [NET]), { decision: 'not-now', groups: [] })
    const ctx = ctxOf({})
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', quiet), w.transport, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: true, result: [null] })
    expect(ctx.questions).toBe(0)
  })

  it('answers null, and asks nothing, for a held grant that a loud request would ask about again', async () => {
    const w = world()
    w.real.grant(APP, w.real.plan(APP, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] })
    let asked = 0
    const ctx = ctxOf({ heldUse: { needed: () => true, ask: async () => { asked += 1; return { refused: false, takenBack: [] } } } })
    const response = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', quiet), w.transport, undefined, ctx)
    expect(response).toEqual({ id: 'req-1', ok: true, result: [null] })
    expect(asked).toBe(0)
    const loud = await handleControlRequest(w.broker, frameFor(APP), envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    expect(loud).toMatchObject({ ok: true })
    expect(asked, 'the same request without the flag does ask').toBe(1)
  })

  it('does not take the frame\'s one place for a question', async () => {
    const w = world()
    const frame = frameFor(APP)
    let release!: (answer: CodeGrantAnswer) => void
    const open = new Promise<CodeGrantAnswer>((resolve) => { release = resolve })
    const ctx = ctxOf({ askCodeGrant: async () => await open })
    const loud = handleControlRequest(w.broker, frame, envelope('use.request', { codes: [NET] }), w.transport, undefined, ctx)
    const meanwhile = await handleControlRequest(w.broker, frame, envelope('use.request', quiet), w.transport, undefined, ctx)
    expect(meanwhile).toEqual({ id: 'req-1', ok: true, result: [null] })
    release({ decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] })
    expect(await loud).toMatchObject({ ok: true })
  })
})

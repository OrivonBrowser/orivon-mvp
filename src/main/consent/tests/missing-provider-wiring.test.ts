import { describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'
import type { QuestionResult } from '../../shell/question/question-spec.js'
import type { SubsystemContext } from '../../registry.js'

const asked = vi.hoisted(() => vi.fn<(caller: unknown, spec: unknown, signal: AbortSignal) => Promise<unknown>>())
vi.mock('../ask-caller.js', () => ({
  askCaller: asked,
  watchCaller: () => ({ signal: new AbortController().signal, dispose: () => {} }),
  holdCaller: () => () => {}
}))

const { missingProviderSheetFor } = await import('../missing-provider-wiring.js')

const ORIGIN = 'https://shop.example'
const BTC = 'BTC_NET_0_1'
const notNow: QuestionResult = { response: 1, checkboxChecked: false, clicked: true, option: 'not-now' }
const caller: CodeGrantCaller = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 'tab' }) }

function world () {
  const hasProvider = vi.fn(() => false)
  const ctx = {
    privateSession: false,
    broker: { use: { granted: () => [{ principal: ORIGIN, code: 'PAY_0_1' }, { principal: ORIGIN, code: BTC }] } },
    standards: {
      useRouter: { hasProvider },
      view: { describe: () => ({ title: 'Bitcoin network', groups: [], definedBy: BTC }), lookup: () => ({ code: BTC, kind: 'network' }) },
      providers: { coreFor: () => [], providersFor: () => [] },
      connectionLevels: { levelOf: () => undefined }
    },
    openTabs: undefined
  } as unknown as SubsystemContext
  return { hasProvider, sheet: missingProviderSheetFor(ctx, []) }
}

describe('the missing-provider sheet over this process', () => {
  it('looks for no integration to provide PAY_0_1: the browser answers it through a door of its own, so an Allow is not followed by "none yet"', async () => {
    asked.mockResolvedValue(notNow)
    const { hasProvider, sheet } = world()
    await sheet?.afterAllow(ORIGIN, ['PAY_0_1'], caller)
    expect(asked).not.toHaveBeenCalled()
    expect(hasProvider).not.toHaveBeenCalledWith('PAY_0_1', expect.anything())
  })

  it('still asks for a code that nothing provides', async () => {
    asked.mockResolvedValue(notNow)
    const { hasProvider, sheet } = world()
    await sheet?.afterAllow(ORIGIN, ['PAY_0_1', BTC], caller)
    expect(hasProvider).toHaveBeenCalledWith(BTC, ORIGIN)
    expect(asked).toHaveBeenCalledTimes(1)
  })
})

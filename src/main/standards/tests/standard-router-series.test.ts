import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter, type CodeProvider, type ProviderTable } from '../standard-router.js'

const CODE = 'ETH_0_1'
const SITE = 'https://shop.example'
const ADDRESS = '0x914d7fec6aac8cd542e72bca78b30650d45643d7'
const never = new AbortController().signal

const eth = OFFICIAL_MODULES.find((module) => module.code === CODE) as StandardModule
const SERIES = ['sendSeries', 'seriesStatus', 'seriesCancel']
const PROGRESS = { id: 'a1', state: 'sending', chainId: 1, steps: [{ state: 'waiting', hash: null, block: null, cost: null, reason: null, check: null, error: null }] }

/** A provider that records what it is asked and answers each function of ETH_0_1 as `answers` says. */
function provider (id: string, answers: Record<string, unknown>, extra: Partial<CodeProvider> = {}): CodeProvider & { asked: string[] } {
  const asked: string[] = []
  return { id, name: id, where: 'this computer', codes: [CODE], ...extra, asked, call: async (_code, fn) => { asked.push(fn); return answers[fn] } }
}

/** What an installed provider that declares ETH_0_1 would answer: every function, the series ones included. */
const integration = (): ReturnType<typeof provider> => provider('an-integration', { getAddresses: [ADDRESS], signMessage: new Uint8Array(65), sendSeries: PROGRESS, seriesStatus: PROGRESS, seriesCancel: true, signTransactions: [new Uint8Array(100)] })

/** What the browser registers as its own for the series group, as the wallet does. */
const browser = (answers: Record<string, unknown> = { sendSeries: PROGRESS, seriesStatus: null, seriesCancel: false }): ReturnType<typeof provider> => provider('the-browser', answers, { groups: { [CODE]: ['series'] } })

function setup (ordinary: CodeProvider[], core: CodeProvider[]) {
  const table: ProviderTable = { providersFor: () => ordinary, coreFor: () => core }
  const now = Date.now
  return createStandardRouter({ registry: createStandardRegistry([eth]).asView(), providers: table, now, tracker: createCallTracker({ now }) })
}

const series = { chainId: 1, steps: [{ to: ADDRESS, gas: 90_000 }] }
const useCall = (fn: string, args: readonly unknown[], caller = SITE) => ({ ...topLevel(caller, Date.now(), 10_000), code: CODE, fn, args })

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('the series group of ETH_0_1', () => {
  it('is answered by the browser\'s own provider and never by an installed provider that declares ETH_0_1', async () => {
    const other = integration()
    const own = browser()
    const router = setup([other], [own])
    await expect(router.call(useCall('sendSeries', [series]), never)).resolves.toEqual(PROGRESS)
    await expect(router.call(useCall('seriesStatus', ['a1']), never)).resolves.toBeNull()
    await expect(router.call(useCall('seriesCancel', ['a1']), never)).resolves.toBe(false)
    expect(own.asked).toEqual(SERIES)
    expect(other.asked).toEqual([])
    // The groups an installed provider may answer are still its own.
    await router.call(useCall('signMessage', [new Uint8Array(4)]), never)
    expect(other.asked).toEqual(['signMessage'])
    expect(own.asked).toEqual(SERIES)
  })

  it('is unavailable when only an installed provider offers ETH_0_1, and that provider is asked nothing', async () => {
    const other = integration()
    const router = setup([other], [])
    for (const [fn, args] of [['sendSeries', [series]], ['seriesStatus', ['a1']], ['seriesCancel', ['a1']]] as const) {
      expect(await failure(router.call(useCall(fn, args), never)), fn).toBe('unavailable')
    }
    expect(other.asked).toEqual([])
  })

  it('is no more than a grant of series: a site that may ask for it cannot reach a call that signs a series and hands the bytes back, which the module does not have, and no provider is asked', async () => {
    const other = integration()
    const own = browser()
    const router = setup([other, own], [own])
    expect(await failure(router.call(useCall('signTransactions', [[{ to: ADDRESS, gas: 21_000, chainId: 1 }]]), never))).toBe('invalid')
    expect(other.asked).toEqual([])
    expect(own.asked).toEqual([])
    expect(router.hasProvider(CODE, SITE)).toBe(true)
  })

  it('refuses a call that is not the shape of the module before any provider is asked', async () => {
    const own = browser()
    const router = setup([], [own])
    expect(await failure(router.call(useCall('sendSeries', [{ chainId: 1, steps: Array.from({ length: 9 }, () => series.steps[0]) }]), never))).toBe('invalid')
    expect(await failure(router.call(useCall('sendSeries', [{ chainId: 1, steps: [{ to: ADDRESS, nonce: 3 }] }]), never))).toBe('invalid')
    expect(await failure(router.call(useCall('sendSeries', [{ chainId: 1, steps: [{ to: ADDRESS, maxFeePerGas: '0x1' }] }]), never))).toBe('invalid')
    expect(own.asked).toEqual([])
  })

  it('never hands a page a signed transaction, whatever the provider answers: a result that is bytes or has a field the shape does not is not an answer', async () => {
    const signed = new Uint8Array(100)
    for (const answer of [signed, { ...PROGRESS, signed }, { ...PROGRESS, steps: [{ ...PROGRESS.steps[0], raw: signed }] }]) {
      const router = setup([], [browser({ sendSeries: answer })])
      expect(await failure(router.call(useCall('sendSeries', [series]), never))).not.toBe('resolved')
    }
  })

  it('is asked of the core for an internal caller too: the browser\'s own code never reaches an installed provider with it', async () => {
    const other = integration()
    const own = browser()
    const router = setup([other], [own])
    await expect(router.callInternal('internal:payments', CODE, 'seriesStatus', ['a1'], { onBehalfOf: SITE, sender: 4 }), 'the call is made').resolves.toBeNull()
    expect(other.asked).toEqual([])
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const NET = 'BTC_NET_0_1'

/** A provider whose work ends when the test says, whoever has stopped waiting for it. */
function slow () {
  const state = { finish: (): void => {}, asked: 0 }
  const provider: CodeProvider = {
    id: 'only',
    name: 'only',
    where: 'this computer',
    codes: [NET],
    call: async () => {
      state.asked++
      return await new Promise<number>((resolve) => { state.finish = () => { resolve(7) } })
    }
  }
  return { provider, state }
}

function routerOver (only: CodeProvider) {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? [only] : [], coreFor: () => [] }, now: Date.now })
}

const tick = async (): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, 5) })

/** Whether `work` has settled, as of the last time the state is read. */
function watch (work: Promise<void> | undefined): { readonly over: () => boolean } {
  let over = false
  void work?.then(() => { over = true })
  return { over: () => over }
}

describe('the work a call by main-process code asked of a provider', () => {
  afterEach(() => { vi.useRealTimers() })

  it('is handed to the caller as a promise that settles when the provider\'s work has ended, after the caller stopped waiting for it', async () => {
    const { provider, state } = slow()
    const router = routerOver(provider)
    const left = new AbortController()
    const ended: Promise<void>[] = []
    const call = router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { signal: left.signal, onWork: (over) => { ended.push(over) } })
    while (state.asked === 0) await Promise.resolve()
    left.abort()
    await expect(call).rejects.toMatchObject({ code: 'closed' })
    expect(ended).toHaveLength(1)
    const work = watch(ended[0])
    await tick()
    expect(work.over()).toBe(false)
    state.finish()
    await tick()
    expect(work.over()).toBe(true)
  })

  it('is counted as ended once it has run a call\'s longest wait past the call\'s deadline, for a provider that never ends', async () => {
    vi.useFakeTimers()
    const { provider } = slow()
    const router = routerOver(provider)
    const ended: Promise<void>[] = []
    const call = router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onWork: (over) => { ended.push(over) } }).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(0)
    const work = watch(ended[0])
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs)
    expect(await call).toMatchObject({ code: 'timeout' })
    expect(work.over()).toBe(false)
    await vi.advanceTimersByTimeAsync(USE_LIMITS.maxCallMs + 1)
    expect(work.over()).toBe(true)
  })

  it('is handed to the caller of a call that was refused before any provider was asked as nothing at all', async () => {
    const { provider, state } = slow()
    const router = routerOver(provider)
    const gone = new AbortController()
    gone.abort()
    const ended: Promise<void>[] = []
    await expect(router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { signal: gone.signal, onWork: (over) => { ended.push(over) } })).rejects.toMatchObject({ code: 'closed' })
    expect(ended).toHaveLength(0)
    expect(state.asked).toBe(0)
  })
})

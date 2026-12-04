import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { PAGE_LANE_IN_FLIGHT, createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const VERIFIER = 'internal:verifier'

/** A provider whose calls wait until `release`, and that keeps the context of each. */
function waiting (): CodeProvider & { contexts: ProviderContext[], release: () => void } {
  let release: () => void = () => {}
  const held = new Promise<number>((resolve) => { release = () => { resolve(7) } })
  const contexts: ProviderContext[] = []
  return { id: 'resolver', name: 'resolver', where: 'this computer', codes: [NET], contexts, release, call: async (_code, _fn, _args, context) => { contexts.push(context); return await held } }
}

function routerOver (provider: CodeProvider) {
  return createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now })
}

/** What the call ended with: its code, or `resolved`. */
async function ended (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

/** The browser's call for a load of `name`, as the verifier host's calls arrive. */
const loadOf = (router: ReturnType<typeof routerOver>, name: string, lane?: 'page') =>
  router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: `load of ${name}`, provider: 'resolver', ...(lane === undefined ? {} : { lane }) })

describe('the verifier\'s calls to one resolver, while a page waits on the answer', () => {
  it('end limit for a load of a page when sixteen slow lookups of other names hold the resolver\'s places (the gap, with no lane)', async () => {
    const provider = waiting()
    const router = routerOver(provider)
    const others = Array.from({ length: USE_LIMITS.inFlightPerCode }, (_, index) => loadOf(router, `slow-${String(index)}.fixturens`))
    expect(await ended(loadOf(router, 'site.fixturens'))).toBe('limit')
    provider.release()
    await Promise.all(others)
  })

  it('answer a load of a page the person opened in its own lane, however many other lookups wait', async () => {
    const provider = waiting()
    const router = routerOver(provider)
    const others = Array.from({ length: USE_LIMITS.inFlightPerCode }, (_, index) => loadOf(router, `slow-${String(index)}.fixturens`))
    const page = loadOf(router, 'site.fixturens', 'page')
    expect(await ended(loadOf(router, 'one-more.fixturens'))).toBe('limit')
    provider.release()
    expect(await ended(page)).toBe('resolved')
    await Promise.all(others)
  })

  it('keep the lane to its own few places: the one past them ends limit, and the places other calls hold stay as they were', async () => {
    const provider = waiting()
    const router = routerOver(provider)
    const pages = Array.from({ length: PAGE_LANE_IN_FLIGHT }, (_, index) => loadOf(router, `page-${String(index)}.fixturens`, 'page'))
    expect(await ended(loadOf(router, 'one-more.fixturens', 'page'))).toBe('limit')
    const others = Array.from({ length: USE_LIMITS.inFlightPerCode }, (_, index) => loadOf(router, `slow-${String(index)}.fixturens`))
    expect(await ended(loadOf(router, 'one-more.fixturens'))).toBe('limit')
    provider.release()
    await Promise.all([...pages, ...others])
  })

  it('count a page lane call that was cancelled until its provider has finished, as every call is', async () => {
    const provider = waiting()
    const router = routerOver(provider)
    const gone = new AbortController()
    const pages = Array.from({ length: PAGE_LANE_IN_FLIGHT }, (_, index) => router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: `load of page-${String(index)}.fixturens`, provider: 'resolver', lane: 'page', signal: gone.signal }))
    gone.abort()
    for (const page of pages) expect(await ended(page)).toBe('closed')
    expect(await ended(loadOf(router, 'site.fixturens', 'page'))).toBe('limit')
    provider.release()
  })

  it('hand the provider the lane of the call, and nothing of it when the call has none', async () => {
    const provider = waiting()
    const router = routerOver(provider)
    const pending = [loadOf(router, 'site.fixturens', 'page'), loadOf(router, 'other.fixturens')]
    provider.release()
    await Promise.all(pending)
    expect(provider.contexts.map((context) => Object.keys(context).sort())).toEqual([['deadlineAt', 'depth', 'lane', 'prove', 'signal'], ['deadlineAt', 'depth', 'prove', 'signal']])
    expect(provider.contexts[0]?.lane).toBe('page')
  })

  it('keep the lane of a call for the calls made inside it, which count in the lane and not among the others', async () => {
    const inner = { ...waiting(), id: 'inner' }
    const asked: string[] = []
    const outer: CodeProvider = {
      id: 'outer',
      name: 'outer',
      where: 'this computer',
      codes: [NET],
      call: async (_code, _fn, _args, context) => {
        const holds = Array.from({ length: PAGE_LANE_IN_FLIGHT }, () => router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { parent: context, provider: 'inner' }))
        asked.push(await ended(router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { parent: context, provider: 'inner' })))
        // A call that has no lane still has its own places beside the lane's.
        const other = router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: 'load of other.fixturens', provider: 'inner' })
        inner.release()
        asked.push(await ended(other))
        await Promise.all(holds)
        return 7
      }
    }
    const router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [outer, inner], coreFor: () => [] }, now: Date.now })
    await router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: 'load of site.fixturens', provider: 'outer', lane: 'page' })
    expect(asked).toEqual(['limit', 'resolved'])
  })
})

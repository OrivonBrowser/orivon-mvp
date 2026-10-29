import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { BUCKET_CAPACITY, createStandardRouter, type CodeProvider } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const NODE = integrationPrincipal('https://resolver.example', 'node') ?? ''
const never = new AbortController().signal

const provider: CodeProvider = { id: 'p', name: 'p', where: 'here', codes: [NET], call: async () => 7 }

function build (): ReturnType<typeof createStandardRouter> {
  return createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now })
}

const nested = (root: string | undefined, caller = NODE) => ({
  caller, ...(root === undefined ? {} : { onBehalfOf: root }), depth: 2, deadlineAt: Date.now() + 10_000, code: NET, fn: 'getBlockHeight', args: []
})

async function code (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('calls an integration makes inside a request', () => {
  it('are metered per integration and chain root: one site\'s flood through an integration leaves another site\'s calls their own bucket', async () => {
    const router = build()
    for (let index = 0; index < BUCKET_CAPACITY; index++) await router.forBroker.call(nested('https://a.example'), never)
    expect(await code(router.forBroker.call(nested('https://a.example'), never))).toBe('limit')
    expect(await code(router.forBroker.call(nested('https://b.example'), never))).toBe('resolved')
  })

  it('are counted in flight per chain root as well', async () => {
    let release: () => void = () => {}
    const held = new Promise<number>((resolve) => { release = () => { resolve(7) } })
    const router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [{ ...provider, call: async () => await held }], coreFor: () => [] }, now: Date.now })
    const flood = Array.from({ length: USE_LIMITS.inFlightPerCode }, () => router.forBroker.call(nested('https://a.example'), never))
    expect(await code(router.forBroker.call(nested('https://a.example'), never))).toBe('limit')
    const other = router.forBroker.call(nested('https://b.example'), never)
    release()
    await Promise.all([...flood, other])
  })

  it('leave an integration\'s call on its own behalf, and a site\'s call, metered by who made it as before', async () => {
    const router = build()
    for (let index = 0; index < BUCKET_CAPACITY; index++) await router.forBroker.call(nested(undefined), never)
    expect(await code(router.forBroker.call(nested(undefined), never))).toBe('limit')
    expect(await code(router.forBroker.call(nested('https://a.example'), never))).toBe('resolved')
    expect(await code(router.forBroker.call(nested(undefined, 'https://site.example'), never))).toBe('resolved')
  })
})

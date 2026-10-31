import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const BROWSER = 'internal:browser'
const never = new AbortController().signal

function provider (id: string): CodeProvider & { calls: Array<{ ctx: ProviderContext }> } {
  const calls: Array<{ ctx: ProviderContext }> = []
  return { id, name: id, where: 'this computer', codes: [NET], calls, async call (_code, _fn, _args, ctx) { calls.push({ ctx }); return 3 } }
}

const useCall = () => ({ ...topLevel('https://bisq.eth', Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] as readonly unknown[] })

describe('the page that made a call', () => {
  it('is told to the browser\'s own code for the first call of a chain and not for one made inside it', async () => {
    const inner = provider('inner')
    const only = provider('only')
    const router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [only, inner], coreFor: () => [] }, now: Date.now })
    const page = { contents: () => 'the tab', stillOn: () => true }
    await router.call({ ...useCall(), page }, never)
    expect(router.partiesOf(only.calls[0]?.ctx as ProviderContext)?.page).toBe(page)
    await router.call(useCall(), never)
    expect(router.partiesOf(only.calls[1]?.ctx as ProviderContext)?.page).toBeUndefined()
    await router.callInternal(BROWSER, NET, 'getBlockHeight', [], { provider: 'inner', parent: only.calls[0]?.ctx as ProviderContext })
    expect(router.partiesOf(inner.calls[0]?.ctx as ProviderContext)).not.toHaveProperty('page')
  })
})

describe('a provider that says the call is closed', () => {
  it('is believed: the page reads closed and no next provider is asked', async () => {
    const next = provider('next')
    const closing: CodeProvider = { id: 'closing', name: 'closing', where: 'this computer', codes: [NET], async call () { throw Object.assign(new Error('the sheet ended'), { code: 'closed' }) } }
    const router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [closing, next], coreFor: () => [] }, now: Date.now })
    await expect(router.call(useCall(), never)).rejects.toMatchObject({ code: 'closed' })
    expect(next.calls).toEqual([])
  })
})


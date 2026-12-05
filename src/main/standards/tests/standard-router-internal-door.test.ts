import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { topLevel } from '../../../standards/call-context.js'
import { MAX_OWN_INDEXES } from '../../../wallet/address-groups.js'
import { BUCKET_CAPACITY, createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NET = 'BTC_NET_0_1'
const never = new AbortController().signal

/** One provider that records the context of each call it is handed. */
function recording (): CodeProvider & { contexts: ProviderContext[] } {
  const contexts: ProviderContext[] = []
  return {
    id: 'only',
    name: 'only',
    where: 'this computer',
    codes: [NET],
    contexts,
    async call (_code, _fn, _args, ctx) {
      contexts.push(ctx)
      return 7
    }
  }
}

function routerOver (only: CodeProvider) {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? [only] : [], coreFor: () => [] }, now: Date.now })
}

describe('what a provider can learn of the door a call came through', () => {
  it('says a call came through the internal door and no other, whatever its caller is named', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.call({ ...topLevel('internal:payments', Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], {})
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments' })
    expect(router.partiesOf(only.contexts[1] as ProviderContext)).toEqual({ caller: 'internal:payments', internal: true })
  })

  it('hands the tab an internal call serves to the providers that ask whom it serves', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: SITE, sender: 12 })
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments', onBehalfOf: SITE, sender: 12, internal: true })
  })

  it('marks work no tab caused, for the providers that ask the person over the wallet\'s own page', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: SITE, background: true })
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments', onBehalfOf: SITE, background: true, internal: true })
  })

  it('does not mark a call background when a tab caused it', async () => {
    const only = recording()
    const router = routerOver(only)
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: SITE, sender: 4, background: true })
    expect(router.partiesOf(only.contexts[0] as ProviderContext)).toEqual({ caller: 'internal:payments', onBehalfOf: SITE, sender: 4, internal: true })
  })
})

describe('the way a provider says which host answered', () => {
  it('is handed to the provider of a call the internal door was given one for, and to none made inside it', async () => {
    const only = recording()
    const router = routerOver(only)
    const heard: Array<string | undefined> = []
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { hostAsked: (route) => { heard.push(route) } })
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], {})
    const first = only.contexts[0] as ProviderContext
    expect(first.hostAsked).toBeTypeOf('function')
    first.hostAsked?.('nym')
    expect(heard).toEqual(['nym'])
    expect((only.contexts[1] as ProviderContext).hostAsked).toBeUndefined()
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { parent: first, hostAsked: () => { heard.push('nested') } })
    expect((only.contexts[2] as ProviderContext).hostAsked).toBeUndefined()
  })
})

describe('the bucket of the browser\'s own reads of the Bitcoin node', () => {
  const frozen = () => {
    const registry = createStandardRegistry([moduleJson() as StandardModule])
    return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? [recording()] : [], coreFor: () => [] }, now: () => 5_000 })
  }

  it('holds a burst of three reads of every address a payment may spend, so the sheet, the plan again at Pay and the executor all fit', async () => {
    const router = frozen()
    const reads = 3 * (MAX_OWN_INDEXES + 2)
    let allowed = 0
    for (let at = 0; at < 2 * reads; at += 1) {
      const answer = await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: SITE }).catch((error: { code?: string }) => error.code)
      if (answer === 'limit') break
      allowed += 1
    }
    expect(allowed).toBeGreaterThanOrEqual(reads)
    expect(allowed).toBeLessThan(2 * reads)
    await expect(router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: 'https://other.example' })).resolves.toBe(7)
  })

  it('keeps the default for a call a page makes', async () => {
    const router = frozen()
    for (let at = 0; at < BUCKET_CAPACITY; at += 1) await router.call({ ...topLevel('internal:payments', 5_000, 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)
    await expect(router.call({ ...topLevel('internal:payments', 5_000, 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never)).rejects.toMatchObject({ code: 'limit' })
  })
})

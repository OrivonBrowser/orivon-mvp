import { describe, expect, it } from 'vitest'
import type { AnsweredRead, HandedCall, SignedAs } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

// What the router tells the browser of the reads a host makes: which provider answered each, and whether the answer was proven. A caller of the chain sets the listener; a provider never does.
const NET = 'BTC_NET_0_1'
const PAGE = 'https://site.example'

const node = (id: string, proves: boolean, fails = false): CodeProvider => ({
  id, name: id, where: 'this computer', codes: [NET],
  async call (_code, _fn, _args, context) {
    if (fails) throw new Error('down')
    if (proves) context.prove?.(7)
    return 1
  }
})

async function seen (providers: readonly CodeProvider[], proof?: 'with' | 'only'): Promise<AnsweredRead[]> {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  const router = createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? providers : [], coreFor: () => [] }, now: Date.now })
  const reads: AnsweredRead[] = []
  const call = { caller: PAGE, code: NET, fn: 'getBlockHeight', args: [], depth: 2, deadlineAt: Date.now() + 10_000, answered: (read: AnsweredRead) => { reads.push(read) }, ...(proof === undefined ? {} : { proof }) }
  await router.call(call as never, new AbortController().signal).catch(() => undefined)
  return reads
}

describe('what the browser is told of the calls of a chain and of a signature', () => {
  const routerOver = (provider: CodeProvider): ReturnType<typeof createStandardRouter> => {
    const registry = createStandardRegistry([moduleJson() as StandardModule])
    return createStandardRouter({ registry: registry.asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now })
  }

  it('tells of a call before a provider has it, one that then fails included, and of none that no provider was asked', async () => {
    const calls: HandedCall[] = []
    const at = async (provider: CodeProvider, deadlineAt: number): Promise<void> => {
      const call = { caller: PAGE, code: NET, fn: 'getBlockHeight', args: [], depth: 2, deadlineAt, handed: (each: HandedCall) => { calls.push(each) } }
      await routerOver(provider).call(call as never, new AbortController().signal).catch(() => undefined)
    }
    await at(node('late', false), Date.now() - 1)
    expect(calls).toEqual([])
    await at(node('down', false, true), Date.now() + 10_000)
    expect(calls).toEqual([{ code: NET, group: 'read' }])
  })

  it('hands the name of a signature to the browser\'s own call alone, and to no call made inside it', async () => {
    const told: SignedAs[] = []
    const found: unknown[] = []
    let router: ReturnType<typeof createStandardRouter> | undefined
    router = routerOver({
      id: 'crypto', name: 'crypto', where: 'this computer', codes: [NET],
      async call (_code, _fn, _args, context) {
        const parties = router?.partiesOf(context)
        found.push(parties?.signed)
        if (found.length === 1) await router?.callInternal('internal:payments', NET, 'getBlockHeight', [], { parent: context, signed: () => { throw new Error('not of a nested call') } })
        parties?.signed?.({ id: 'ab' })
        return 1
      }
    })
    await router.callInternal('internal:payments', NET, 'getBlockHeight', [], { onBehalfOf: PAGE, signed: (as) => { told.push(as) } })
    expect(found[1]).toBeUndefined()
    expect(told).toEqual([{ id: 'ab' }])
  })
})

describe('the reads the browser is told of', () => {
  it('names the provider of a read asked with proof, and whether it proved it', async () => {
    expect(await seen([node('proving', true)], 'with')).toEqual([{ code: NET, provider: 'proving', depth: 2, proof: true, proven: true }])
    expect(await seen([node('plain', false)], 'with')).toMatchObject([{ provider: 'plain', proof: true, proven: false }])
  })

  it('tells a read made without proof as unproven, whatever the node could prove', async () => {
    expect(await seen([node('proving', true)])).toMatchObject([{ provider: 'proving', proof: false, proven: false }])
  })

  it('tells nothing of a provider that failed, nor of one passed over for not proving', async () => {
    expect(await seen([node('down', false, true), node('answering', false)])).toMatchObject([{ provider: 'answering' }])
    expect(await seen([node('plain', false), node('proving', true)], 'only')).toMatchObject([{ provider: 'proving' }])
    expect(await seen([node('down', false, true)])).toEqual([])
  })
})

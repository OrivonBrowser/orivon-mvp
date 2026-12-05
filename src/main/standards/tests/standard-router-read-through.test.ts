import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

// A chain that begins with the browser's own call may ask which providers answered the reads made inside it with proof asked, so what the chain proves is held to what those providers are rated at.
const NET = 'BTC_NET_0_1'
const VERIFIER = 'internal:verifier'

/** A provider that answers `height`, proving it when `proves`; the provider of the chain's first call is built over `inside`, which makes the reads. */
function node (id: string, height: number, proves: boolean): CodeProvider {
  return { id, name: id, where: 'this computer', codes: [NET], async call (_code, _fn, _args, context) { if (proves) context.prove?.(7); return height } }
}

type Reads = (context: ProviderContext, router: ReturnType<typeof routerOver>) => Promise<unknown>

/** A provider that makes `reads` when it is asked at `depth` and answers `0` when a read of its own chain's walk reaches it at another. */
function resolver (id: string, reads: Reads, ofRouter: () => ReturnType<typeof routerOver>, depth = 1): CodeProvider {
  return { id, name: id, where: 'this computer', codes: [NET], async call (_code, _fn, _args, context) { return context.depth === depth ? await reads(context, ofRouter()) : 0 } }
}

function routerOver (providers: readonly CodeProvider[]) {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? providers : [], coreFor: () => [] }, now: Date.now })
}

/** The chain: `resolver` is asked by the verifier and reads `inside`; every provider that answered a read it made with proof is told to the sink. */
async function chain (reads: Reads, providers: readonly CodeProvider[]): Promise<string[]> {
  const told: string[] = []
  let router: ReturnType<typeof routerOver> | undefined
  const first = resolver('resolver', reads, () => router as ReturnType<typeof routerOver>)
  router = routerOver([first, ...providers])
  await router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { provider: 'resolver', readThrough: (provider) => { told.push(provider) } })
  return told
}

/** What a read of the standard's number resolves to: the number, which the resolver answers with, whether or not the read asked for proof (a proof ask resolves to `{ value }`). */
const valueOf = (answer: unknown): unknown => typeof answer === 'object' && answer !== null && 'value' in answer ? (answer as { value: unknown }).value : answer

const read = (provider: string, proof?: 'with' | 'only'): Reads => async (context, router) =>
  valueOf(await router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { parent: context, provider, ...(proof === undefined ? {} : { proof }) }))

describe('the providers a chain\'s reads with proof were answered through', () => {
  it('tells the first asker the provider that proved a read made inside the call', async () => {
    expect(await chain(read('proving', 'with'), [node('proving', 5, true)])).toEqual(['proving'])
  })

  it('tells it the provider that did not prove too, so the page is held to the node that said it as well', async () => {
    expect(await chain(read('plain', 'with'), [node('plain', 5, false)])).toEqual(['plain'])
  })

  it('tells it every read a chain makes, from the provider of each', async () => {
    const reads: Reads = async (context, router) => {
      await read('first', 'with')(context, router)
      return await read('second', 'with')(context, router)
    }
    expect(await chain(reads, [node('first', 1, true), node('second', 2, false)])).toEqual(['first', 'second'])
  })

  it('tells it nothing for a read made without proof, which no provider was asked to prove', async () => {
    expect(await chain(read('proving'), [node('proving', 5, true)])).toEqual([])
  })

  it('names only the provider that answered a read made with `only`, not the one it passed over', async () => {
    const reads: Reads = async (context, router) => valueOf(await router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { parent: context, proof: 'only' }))
    expect(await chain(reads, [node('passed-over', 1, false), node('answering', 2, true)])).toEqual(['answering'])
  })

  it('tells it the provider of a read made two calls down, as the chain is asked through each', async () => {
    const middle = (ofRouter: () => ReturnType<typeof routerOver>): CodeProvider => resolver('middle', read('deep', 'with'), ofRouter, 2)
    let router: ReturnType<typeof routerOver> | undefined
    const told: string[] = []
    const first = resolver('first', async (context, over) => await over.callInternal(VERIFIER, NET, 'getBlockHeight', [], { parent: context, provider: 'middle' }), () => router as ReturnType<typeof routerOver>)
    router = routerOver([first, middle(() => router as ReturnType<typeof routerOver>), node('deep', 3, true)])
    await router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { provider: 'first', readThrough: (provider) => { told.push(provider) } })
    expect(told).toEqual(['deep'])
  })

  it('tells it nothing for a read that failed', async () => {
    const failing: CodeProvider = { id: 'failing', name: 'failing', where: 'here', codes: [NET], async call () { throw new Error('down') } }
    const reads: Reads = async (context, router) => await read('failing', 'with')(context, router).catch(() => 0)
    expect(await chain(reads, [failing])).toEqual([])
  })

  it('leaves a chain that asked nothing as it was', async () => {
    let router: ReturnType<typeof routerOver> | undefined
    const first = resolver('resolver', read('proving', 'with'), () => router as ReturnType<typeof routerOver>)
    router = routerOver([first, node('proving', 5, true)])
    await expect(router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { provider: 'resolver' })).resolves.toBe(5)
  })
})

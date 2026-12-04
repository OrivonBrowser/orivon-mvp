import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const WALLET = 'internal:wallet'

/** A provider that answers `height`, proving it at `block` when it has one, and records what it was asked of the proof. */
function provider (id: string, height: number, block?: number, asked: Array<'with' | 'only' | undefined> = []): CodeProvider {
  return { id, name: id, where: 'this computer', codes: [NET], async call (_code, _fn, _args, context) { asked.push(context.proof); if (block !== undefined) context.prove?.(block); return height } }
}

function routerOver (providers: readonly CodeProvider[]) {
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? providers : [], coreFor: () => [] }, now: Date.now })
}

describe('the browser\'s own call that asks for proof', () => {
  it('is handed the value, whether it is proven and the block the provider named, and the provider is told what was asked', async () => {
    const asked: Array<'with' | 'only' | undefined> = []
    const router = routerOver([provider('node', 812, 19_000_000, asked)])
    await expect(router.callInternal(WALLET, NET, 'getBlockHeight', [], { proof: 'with' })).resolves.toEqual({ value: 812, proven: true, block: 19_000_000 })
    expect(asked).toEqual(['with'])
  })

  it('is answered with the value alone, and a provider told nothing, when it asks none', async () => {
    const asked: Array<'with' | 'only' | undefined> = []
    const router = routerOver([provider('node', 812, 19_000_000, asked)])
    await expect(router.callInternal(WALLET, NET, 'getBlockHeight', [], {})).resolves.toBe(812)
    expect(asked).toEqual([undefined])
  })

  it('passes over a provider that did not prove the answer when it asks `only`, and walks on to the next', async () => {
    const router = routerOver([provider('first', 1), provider('second', 2, 7)])
    await expect(router.callInternal(WALLET, NET, 'getBlockHeight', [], { proof: 'only' })).resolves.toEqual({ value: 2, proven: true, block: 7 })
    await expect(router.callInternal(WALLET, NET, 'getBlockHeight', [], { proof: 'with' })).resolves.toEqual({ value: 1, proven: false })
  })

  it('is unavailable when it asks `only` and no provider proves', async () => {
    const router = routerOver([provider('first', 1)])
    await expect(router.callInternal(WALLET, NET, 'getBlockHeight', [], { proof: 'only' })).rejects.toMatchObject({ code: 'unavailable' })
  })
})

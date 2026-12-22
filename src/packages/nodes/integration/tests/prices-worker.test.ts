// test:changed reads src/packages/nodes/ scripts/build/bundles/page-script.ts
import { describe, expect, it } from 'vitest'
import type { CodeHandle, IntegrationCallContext } from '../../../../contracts/index.js'
import { BUILD_TIMEOUT_MS, runWorkerScript } from '../../../tests/worker-realm.js'
import { packet } from '../../packet.js'
import { PRICES_DECLARATION, PRICES_SCRIPT_PATH } from '../declaration.js'

const word = (value: bigint): string => value.toString(16).padStart(64, '0')

describe('the prices node as a Worker', () => {
  it('provides the codes its declaration names with no window, and answers a price from a Chainlink round', async () => {
    const worker = await runWorkerScript(packet.scripts[PRICES_SCRIPT_PATH] as string)
    expect([...worker.provided.keys()].sort()).toEqual([...PRICES_DECLARATION.codes].sort())
    const now = BigInt(Math.floor(Date.now() / 1000) - 20)
    const data = Uint8Array.from(Buffer.from([7n, 222_591_664_788n, now, now, 7n].map(word).join(''), 'hex'))
    const use = (async (): Promise<CodeHandle> => ({ call: async () => ({ data, revert: null, offchainLookup: null }) }) as unknown as CodeHandle) as unknown as IntegrationCallContext['use']
    await expect(worker.call('ETH_PRICE_0_1', 'price', use, 'USD')).resolves.toMatchObject({ price: '2225.91664788', sources: 1 })
  }, BUILD_TIMEOUT_MS)
})

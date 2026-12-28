// test:changed reads src/packages/ens/ src/protocols/resolution/ scripts/build/bundles/page-script.ts
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { BUILD_TIMEOUT_MS, runWorkerScript } from '../../../tests/worker-realm.js'
import { fakeUse } from '../../../og/integration/tests/use-world.js'
import { ENS_DECLARATION, ENS_SCRIPT_PATH } from '../declaration.js'
import { packet } from '../../packet.js'
import { ALICE, ownerNode } from './owner-chain.js'

describe('the ENS resolver as a Worker', () => {
  it('provides the codes its declaration names with no window, and answers who controls a name from the nodes of the call', async () => {
    const worker = await runWorkerScript(packet.scripts[ENS_SCRIPT_PATH] as string)
    expect([...worker.provided.keys()].sort()).toEqual([...ENS_DECLARATION.codes ?? []].sort())
    const node = ownerNode({ v1: { 'bisq.eth': ALICE } })
    const { use } = fakeUse(node)
    await expect(worker.call('NAMES_OWNER_0_1', 'owner', use as IntegrationCallContext['use'], 'bisq.eth')).resolves.toMatchObject({ owner: ALICE })
    expect(node.calls.some((call) => call.fn === 'owner')).toBe(true)
  }, BUILD_TIMEOUT_MS)
})

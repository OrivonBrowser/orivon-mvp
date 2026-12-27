// test:changed reads src/packages/wei/ src/protocols/resolution/ scripts/build/bundles/page-script.ts
import { describe, expect, it } from 'vitest'
import { BUILD_TIMEOUT_MS, runWorkerScript } from '../../../tests/worker-realm.js'
import { NAMES_CODE, WEI_SCRIPT_PATH } from '../declaration.js'
import { packet } from '../../packet.js'
import { recordsCall } from '../records.js'
import { fakeNode } from './fake-use.js'
import recorded from './mainnet-replies.json' with { type: 'json' }

describe('the .wei resolver as a Worker', () => {
  it('provides NAMES_0_1 with no window and reads a name through the nodes of the call', async () => {
    const worker = await runWorkerScript(packet.scripts[WEI_SCRIPT_PATH] as string)
    expect([...worker.provided.keys()]).toEqual([NAMES_CODE])
    const first = recorded[0]!
    expect(recordsCall(first.name).data).toBe(first.data)
    const node = fakeNode({ [first.data]: first.reply as `0x${string}` })
    await expect(worker.call(NAMES_CODE, 'resolve', node.context.use, first.name)).resolves.toMatchObject({ ownerDefault: { type: 'ipfs' } })
  }, BUILD_TIMEOUT_MS)
})

// test:changed reads src/packages/og/ src/protocols/resolution/ scripts/build/bundles/page-script.ts
import { describe, expect, it } from 'vitest'
import { BUILD_TIMEOUT_MS, runWorkerScript } from '../../../tests/worker-realm.js'
import { OG_DECLARATION, OG_SCRIPT_PATH } from '../declaration.js'
import { packet } from '../../packet.js'
import { fakeUse } from './use-world.js'
import { VECTORS } from './vectors.js'
import { fakeProvider, worldOf } from './world.js'

const PASSES = VECTORS.find((one) => one.id === 'unwrapped-passes') as (typeof VECTORS)[number]

describe('the .og resolver as a Worker', () => {
  it('provides the code its declaration names with no window, and answers the records of a name from the nodes of the call', async () => {
    const worker = await runWorkerScript(packet.scripts[OG_SCRIPT_PATH] as string)
    expect([...worker.provided.keys()]).toEqual([...OG_DECLARATION.codes ?? []])
    const { use } = fakeUse(fakeProvider(worldOf(PASSES, { spread: 300 }), { maxSpan: 10_000 }))
    await expect(worker.call('NAMES_0_1', 'resolve', use, `${PASSES.label}.og`)).resolves.toMatchObject({ provenance: { by: 'Linagee' } })
  }, BUILD_TIMEOUT_MS)
})

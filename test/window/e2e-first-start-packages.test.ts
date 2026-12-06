// What the packages a build carries meet on a fresh profile's first start: the pass that adds them runs before the first window, and the score provider it ends with is read
// at its name, an `.eth` address, which a read of a name carries through the front of the session. The route's first pass over the sessions has to have begun by then, or the read
// waits out the provider check's whole answer time, the provider is refused as silent and the window waits for all of it.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000
/** The provider check's own limit (`ANSWER_MS` in `src/main/integrations/provider-checks.ts`): a pass that took this long on the provider ended on it. */
const ANSWER_MS = 15_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The marks of the start's line, which the browser prints once the first window is up. */
function marksOf (output: string): Record<string, number | null> {
  const line = output.split('\n').find((each) => each.includes('[orivon][startup] '))
  if (line === undefined) throw new Error('the start printed no start-up line')
  return (JSON.parse(line.slice(line.indexOf('{'))) as { marks: Record<string, number | null> }).marks
}

it('adds the score provider a build carries on the first start of a profile, and the first window does not wait out its check', async () => {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  try {
    expect(await waitFor(() => mainOutput(app).includes('[orivon][startup] ')), 'the start printed its line').toBe(true)
    const output = mainOutput(app)
    expect(output, 'the provider was refused as silent').not.toMatch(/attila-provider\.orivon\.eth.*preinstall-refused:provider-silent/)
    const { packetsStart, packetsAdded } = marksOf(output)
    expect(packetsStart, 'the packages were being added').not.toBeNull()
    expect(packetsAdded, 'the start has the packages').not.toBeNull()
    expect((packetsAdded as number) - (packetsStart as number), 'the pass did not end on the provider check\'s limit').toBeLessThan(ANSWER_MS)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

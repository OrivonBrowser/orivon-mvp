// What the packages a build carries meet on a fresh profile's first start: the pass that adds them runs before the first window, and the score provider it ends with is read
// at its name, an `.eth` address, which a read of a name carries through the front of the session. The route's first pass over the sessions has to have begun by then, or the read
// waits out the provider check's whole answer time, the provider is refused as silent and the window waits for all of it. The subject is the check itself, so the spec reads the
// check's own line (its outcome and its time), never the length of the whole pass: how long the other packages take depends on how loaded the machine is.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000
/** The provider check's own limit (`ANSWER_MS` in `src/main/integrations/provider-checks.ts`): a pass that took this long on the provider ended on it. */
const ANSWER_MS = 15_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** One line of the log for each provider check the start made (`checkScoreProvider`): the address, how it ended and how long it took. */
const CHECK_LINE = /\[integrations\] score provider check of (\S+): (answered|refused \S+) in (\d+) ms/g

/** What each provider check of the start came to, from the browser's own log. */
function checksOf (output: string): Array<{ address: string, outcome: string, ms: number }> {
  return [...output.matchAll(CHECK_LINE)].map((match) => ({ address: match[1] as string, outcome: match[2] as string, ms: Number(match[3]) }))
}

it('adds the score provider a build carries on the first start of a profile, and its check ends before its limit', async () => {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  try {
    expect(await waitFor(() => mainOutput(app).includes('[orivon][startup] ')), 'the start printed its line').toBe(true)
    const output = mainOutput(app)
    expect(output, 'the provider was refused as silent').not.toMatch(/attila-provider\.orivon\.eth.*preinstall-refused:provider-silent/)
    const checks = checksOf(output)
    expect(checks, 'the start checked the score provider the build carries').not.toEqual([])
    for (const { address, outcome, ms } of checks) {
      expect(outcome, `the check of ${address} ended as ${outcome}`).toBe('answered')
      expect(ms, `the check of ${address} ended on its limit`).toBeLessThan(ANSWER_MS)
    }
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

// What the packages a build carries meet on a fresh profile's first start: the pass that adds them runs before the first window, and the score provider it ends with is read
// at its name, an `.eth` address, through the content reader another package of the same pass adds. The pass runs before the verifier is configured, so that read is refused for a passing reason and the retry after the first window adds the
// provider; the retry's read has to end before the check's answer time. The subject is the check itself, so the spec reads the check's own line (its outcome and its time), never the length of the
// whole pass: how long the other packages take depends on how loaded the machine is.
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

it('adds the score provider a build carries after the first start of a profile, by the retry, and its check ends before its limit', async () => {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  try {
    expect(await waitFor(() => mainOutput(app).includes('[orivon][startup] ')), 'the start printed its line').toBe(true)
    // The provider is read at its name through a content reader, another packet of the same pass, so the pass refuses it for a passing reason and the retry after the first window adds it (`RETRY_WAITS_MS`).
    expect(await waitFor(() => checksOf(mainOutput(app)).some((check) => check.outcome === 'answered'), 90_000), 'the retry checked the score provider and it answered').toBe(true)
    const output = mainOutput(app)
    const checks = checksOf(output)
    expect(checks, 'the start checked the score provider the build carries').not.toEqual([])
    const answered = checks.filter((check) => check.outcome === 'answered')
    expect(answered, 'the provider was checked and answered').not.toEqual([])
    for (const { address, ms } of answered) {
      expect(ms, `the check of ${address} ended on its limit`).toBeLessThan(ANSWER_MS)
    }
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

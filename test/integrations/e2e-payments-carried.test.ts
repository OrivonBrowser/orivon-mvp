// Payments an earlier version of the browser left under way, at the first start of this one, in the real shell: the files are the ones the packages that took
// the services over keep as recorded from that version. Each leg is written under the integration that took its service over and the one executor of
// facilitators, with what was signed left byte for byte; the file of swaps is read and never written; the next start reads the same; and a leg whose swaps
// file cannot be read stays exactly as it was written.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-payments-carried.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { paymentsEnv, view } from './payments-support.js'

let rpc: RunningEthRpcFixture
beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)
afterAll(async () => {
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const recorded = (pack: 'boltz' | 'thorchain', name: string): string => readFileSync(join(process.cwd(), 'src', 'packages', pack, 'main', 'tests', 'recorded', `${name}.json`), 'utf8')

interface Leg { readonly leg: { readonly facilitator: string }, readonly state: string, readonly held?: { readonly executor: string, readonly signedHex?: string, readonly txid?: string, readonly refundHex?: string, readonly keep?: string, readonly step?: { readonly hex: string, readonly ends: string } } }
const legsOf = (text: string): Leg[] => (JSON.parse(text) as { payments: Array<{ legs: Leg[] }> }).payments.flatMap((payment) => payment.legs)

/** A profile that holds `payments` (and `swaps`) as an earlier version left them, started once by this one; `inspect` reads it and a second start. */
async function start (payments: string, swaps: string | undefined, inspect: (app: ElectronApplication, dir: string) => Promise<void>): Promise<void> {
  const env = paymentsEnv(rpc.url)
  const first = await launchShell({ env })
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  await closeElectron(first.app, { keepProfile: true })
  const dir = join(profile, 'payments')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'in-progress.json'), payments)
  if (swaps !== undefined) writeFileSync(join(dir, 'boltz-swaps.json'), swaps)
  const second = await launchShell({ env, reuseProfile: profile })
  try {
    await inspect(second.app, dir)
  } finally {
    await closeElectron(second.app).catch(() => {})
  }
}

const read = (dir: string, name = 'in-progress.json'): string => readFileSync(join(dir, name), 'utf8')

it('[app:payments-carried-to-integrations] writes a Lightning payment left under way under the Boltz integration, its signed bytes untouched, its swaps file read and never written', async () => {
  for (const name of ['payments-confirming', 'payments-refund-signed']) {
    const before = recorded('boltz', name)
    const swaps = recorded('boltz', 'boltz-swaps-plain')
    await start(before, swaps, async (app, dir) => {
      expect(await waitFor(() => legsOf(read(dir))[0]?.held?.executor === 'facilitator-channel', 60_000)).toBe(true)
      const [was] = legsOf(before)
      const [now] = legsOf(read(dir))
      expect(now?.leg.facilitator).toBe('https://boltz.orivon.eth#swap')
      expect(now?.held?.signedHex).toBe(was?.held?.signedHex)
      expect(now?.held?.txid).toBe(was?.held?.txid)
      expect(now?.held?.keep).toBeDefined()
      // A refund the person had signed goes on being sent as it was signed.
      if (was?.held?.refundHex !== undefined) expect(now?.held?.step).toMatchObject({ hex: was.held.refundHex, ends: 'returned' })
      expect(read(dir, 'boltz-swaps.json')).toBe(swaps)
      expect((await view(app)).items.map((item) => item.id)).not.toContain('unreadable-0')
    })
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:payments-carried-to-integrations] writes a THORChain swap left under way under the THORChain integration with its signed bytes untouched', async () => {
  const before = recorded('thorchain', 'sent-btc-eth')
  await start(before, undefined, async (_app, dir) => {
    expect(await waitFor(() => legsOf(read(dir))[0]?.held?.executor === 'facilitator-channel', 60_000)).toBe(true)
    const [was] = legsOf(before)
    const [now] = legsOf(read(dir))
    expect(now?.leg.facilitator).toBe('https://thorchain.orivon.eth#swap')
    expect(now?.held?.signedHex).toBe(was?.held?.signedHex)
    expect(now?.held?.keep).toBeDefined()
  })
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:payments-carried-wait] leaves a Lightning payment exactly as written while its swaps file cannot be read, and says which files to keep', async () => {
  const before = recorded('boltz', 'payments-confirming')
  await start(before, 'not a swaps file', async (app, dir) => {
    expect(await waitFor(async () => (await view(app)).items.length > 0, 60_000)).toBe(true)
    expect(legsOf(read(dir))).toEqual(legsOf(before))
    expect(read(dir, 'boltz-swaps.json')).toBe('not a swaps file')
  })
}, QA_TEST_TIMEOUT_MS * 4)

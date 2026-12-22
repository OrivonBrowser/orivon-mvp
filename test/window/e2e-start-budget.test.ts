// The build from source starts within a budget set by a bare Electron app started beside it (scripts/qa/start-budget.mjs):
// a new profile that begins from the default profile as a package's does, and a second start of the same profile. Three of
// each, interleaved with the bare starts, medians, and one repeat before it fails. Orivon is spawned, not driven through
// Playwright, which would hold the app's ready event until it attached.
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { NETWORK_OFF_ENV, QUIET_ENV } from '../../scripts/release/smoke-packaged.mjs'
import { BUDGET_FACTOR_SOURCE, withinBudget } from '../../scripts/qa/start-budget.mjs'
import { launchBare, launchForRecord } from '../../scripts/qa/start-launch.mjs'
import { visibleDesktopRefusal } from '../support/launch-env.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'

const RUNS = 3
const electron = createRequire(import.meta.url)('electron') as string
const root = join(import.meta.dirname, '../..')

interface Series { bare: Array<Awaited<ReturnType<typeof launchBare>>>, records: Array<object | null>, output: string }

async function startOrivon (profile: string, series: Series): Promise<void> {
  series.bare.push(await launchBare(electron, { env: QUIET_ENV }))
  const env = { ...QUIET_ENV, ...NETWORK_OFF_ENV, ORIVON_DEFAULT_PROFILE: 'on', ORIVON_TELEMETRY_HOME: join(profile, 'telemetry-home'), ORIVON_TEST_IMPORT_HOME: join(profile, 'no-browsers-home') }
  const { record, output } = await launchForRecord(electron, { profile, env, args: [HERMETIC_RESOLVER, root] })
  series.records.push(record)
  series.output = output
}

/** Both series from one set of launches, so each profile is started once new and once again. */
async function measure (): Promise<{ first: Series, next: Series }> {
  const first: Series = { bare: [], records: [], output: '' }
  const next: Series = { bare: [], records: [], output: '' }
  for (let at = 0; at < RUNS; at++) {
    const profile = mkdtempSync(join(tmpdir(), 'orivon-start-budget-'))
    try {
      await startOrivon(profile, first)
      await startOrivon(profile, next)
    } finally {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
    }
  }
  return { first, next }
}

it('shows the first window of a new profile, and of its next start, within the budget a bare Electron app sets', async () => {
  expect(visibleDesktopRefusal({ ...process.env, ...QUIET_ENV })).toBeUndefined()
  // Each series asks for its own attempts; a repeat of either measures both again, once.
  const attempts: Array<ReturnType<typeof measure>> = []
  const attempt = async (at: number): ReturnType<typeof measure> => await (attempts[at] ??= measure())
  for (const name of ['first', 'next'] as const) {
    let at = 0
    const { ok, attempts: judged } = await withinBudget(async () => (await attempt(at++))[name], BUDGET_FACTOR_SOURCE)
    for (const { judgement } of judged) console.log(`[start-budget] ${name} start: ${judgement.message}`)
    expect(ok, `${name} start: ${judged.at(-1)?.judgement.message}\n${judged.at(-1)?.series.output.slice(-4000)}`).toBe(true)
  }
}, 240_000)

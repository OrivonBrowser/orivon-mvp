// A profile that holds an earlier version of a package the build carries moves to the build's copy at the start, with nothing answering for the package's site and no question, and a later start finds nothing to do.
// The package is a fixture packet: the page-hosted name resolver of test/apps/integrations/fixturens-resolver/, listed through the test build's own variable.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-carried-packet-moves.test.ts
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { CARRIED_MOVES_FILE } from '../../src/main/preinstalled/carried-move.js'
import { listFixtureSite, recordedOutcome, siteRecords, siteRows, writeListing } from './preinstalled-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const ROW = `${ORIGIN}#fixturens`
const PACKET_NAME = 'orivon.fixturens'
const PUBLISHER = { kind: 'owner' as const, owner: `0x${'a1'.repeat(20)}` }
const TEST_TIMEOUT_MS = APP_CLOSE_RACE_MS * 3 + 420_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const listingOf = async (version: string): Promise<ReturnType<typeof writeListing>> => {
  const files = await withDeclaredTree(fixturensResolverFiles({ appId: PACKET_NAME, version, names: {} })) as Record<string, string>
  return writeListing([await listFixtureSite(SITE, ['fixturens'], files, PUBLISHER)], [])
}

const bundleOf = (userData: string): string | undefined => siteRecords(userData, ORIGIN)[0]?.bundleHash
const settledOf = (userData: string): string | undefined => {
  const file = join(userData, 'integrations', CARRIED_MOVES_FILE)
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { settled: Record<string, string> }).settled[ORIGIN] : undefined
}

it('a profile with an earlier version of a carried package moves to the build\'s copy at the start, with no network and no question', async () => {
  await runPhase('carried-packet-moves', async (check) => {
    const earlier = await listingOf('1.0.0')
    const later = await listingOf('1.1.0')
    const rig = await startRig({}, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: {}, env: earlier.env })
      const userData = profileOf(app)
      check('the package is added', await waitFor(() => recordedOutcome(userData, ORIGIN) === 'installed', 120_000), String(recordedOutcome(userData, ORIGIN)))
      const before = bundleOf(userData)
      check('at its earlier version', siteRecords(userData, ORIGIN)[0]?.version === '1.0.0')
      await closeElectron(app, { keepProfile: true })
      app = undefined
      // A profile an earlier build made holds no record of which copies it has been through.
      rmSync(join(userData, 'integrations', CARRIED_MOVES_FILE), { force: true })

      app = await launchPhase(rig, { names: {}, reuse: userData, env: later.env })
      await stubNativeDialogs(app)
      check('the record moves to the build\'s version', await waitFor(() => siteRecords(userData, ORIGIN)[0]?.version === '1.1.0', 120_000), JSON.stringify(siteRecords(userData, ORIGIN)))
      check('over other files', bundleOf(userData) !== undefined && bundleOf(userData) !== before)
      check('its row keeps its id', siteRows(userData, ORIGIN).map((row) => row.id).join() === ROW)
      check('no question was asked', await questionGone(app))
      check('the copy is written down as considered', await waitFor(() => settledOf(userData) !== undefined, 60_000))
      const moved = bundleOf(userData)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: {}, reuse: userData, env: later.env })
      check('a later start leaves it as it is', bundleOf(userData) === moved && settledOf(userData) !== undefined)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      earlier.dispose()
      later.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

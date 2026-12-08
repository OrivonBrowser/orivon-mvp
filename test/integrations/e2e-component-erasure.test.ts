// What a Delete and a Clear leave in the log of a component that cannot be told them. The browser tells a host the spaces it retired; a component with no `forgetting` and no `clearing` export
// (the committed logic component exports neither) is told nothing, and its host document writes one line of counts to its console, which the browser relays to the log `orivon://report` reads.
// So a Delete told to it leaves one line, and a Clear one more, each naming counts and no stamp.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-component-erasure.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { reportedLog } from '../support/report-log-support.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { componentLogicSiteFiles } from '../apps/integrations/component-logic/site.mjs'
import { seam } from './channel-support.js'

const SITE = 'component-logic.eth'
const ORIGIN = `https://${SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'calc') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + APP_CLOSE_RACE_MS * 2 + 300_000
const STAMPS = ['stamp-not-an-origin-1', 'stamp-not-an-origin-2']

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('a Delete told to a component with no forgetting export leaves one line of counts in the log the report reads, and a Clear one more, and neither names a stamp', async () => {
  await runPhase('component-erasure', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[component-erasure] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const rig = await startRig({ v1: await withDeclaredTree(componentLogicSiteFiles()) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      const running: ElectronApplication = app
      const installed = await seam<{ outcome: string }>(running, 'install', `${ORIGIN}/`)
      if (installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify(installed)}`)
      const started = await seam<{ ok: boolean }>(running, 'start', PRINCIPAL)
      check(`the component's host started (${JSON.stringify(started)})`, started.ok)

      const noForgetting = (lines: string[]): string[] => lines.filter((line) => line.includes('the component has no forgetting export'))
      const noClearing = (lines: string[]): string[] => lines.filter((line) => line.includes('the component has no clearing export'))

      const heard = await seam<boolean>(running, 'forget', PRINCIPAL, STAMPS)
      check('the host acknowledged the Delete, as it can be told nothing more', heard)
      const afterDelete = await reportedLog(running, findChrome(running), (lines) => noForgetting(lines).length > 0)
      check(`the log holds exactly one line of counts for the Delete (${JSON.stringify(noForgetting(afterDelete))})`, noForgetting(afterDelete).length === 1 && noForgetting(afterDelete)[0]?.includes('a Delete of 2 stamps') === true)
      check('and no line of it names a stamp', !afterDelete.some((line) => STAMPS.some((stamp) => line.includes(stamp))))

      const cleared = await seam<boolean>(running, 'forget', PRINCIPAL, [], true)
      check('the host acknowledged the Clear', cleared)
      const afterClear = await reportedLog(running, findChrome(running), (lines) => noClearing(lines).length > 0)
      check(`the log holds exactly one line for the Clear, which names the Clear (${JSON.stringify(noClearing(afterClear))})`, noClearing(afterClear).length === 1 && noClearing(afterClear)[0]?.includes('a Clear') === true)
      check('and the Delete\'s line was not written again', noForgetting(afterClear).length === 1)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

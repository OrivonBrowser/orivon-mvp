// A component whose integration asked for Background execution. The browser starts its host with no tab of the site open, the host's
// document starts the component's second instance beside the one that serves calls (a Worker of its own, which the committed logic
// component has nothing to run in), and calls are still answered by the first. The logic component exports no background run, so
// the second instance is started, found to have nothing to run, and left stopped: no ending is counted and the integration is well.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-component-background.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { componentLogicIntegrations, componentLogicSiteFiles } from '../apps/integrations/component-logic/site.mjs'
import { seam } from './channel-support.js'
import { lifetimeOf, liveHosts, reaches } from './lifetime-support.js'

const SITE = 'component-logic.eth'
const ORIGIN = `https://${SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'calc') ?? ''
const CODE = 'CALC_0_1@component-logic.eth'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
/** Long enough for the first restart of a run that ended (one second) to have come, if one had. */
const NO_RESTART_WITHIN_MS = 3_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Answer = { ok: true, value: unknown } | { ok: false, code: unknown, message: string }

const workersOf = async (app: ElectronApplication): Promise<number> => await seam<number>(app, 'componentWorkers', PRINCIPAL)

/** The site with the calculator's declaration asking for Background execution. */
function backgroundSite (): Record<string, string | Uint8Array> {
  const integrations = componentLogicIntegrations().map((declaration) => (declaration as { type: string }).type === 'crypto' ? { ...declaration, background: true } : declaration)
  return componentLogicSiteFiles({ integrations })
}

it('a component asking for Background execution is started with the browser and gets a second Worker beside the one that serves calls', async () => {
  await runPhase('component-background', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[component-background] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const rig = await startRig({ v1: await withDeclaredTree(backgroundSite()) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' } })
      const kept = profileOf(app)
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`)
      if (installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify(installed)}`)

      await closeElectron(app, { keepProfile: true })
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, reuse: kept })
      const running = app

      const up = await reaches(running, PRINCIPAL, ['running'])
      check(`the host runs from the browser's start with no tab of the site open (${JSON.stringify(up)})`, up !== undefined && (await liveHosts(running)).includes(PRINCIPAL))
      check('a Worker was started for the background instance before any call', await waitFor(async () => await workersOf(running) === 1), `workers: ${String(await workersOf(running))}`)

      const added = await seam<Answer>(running, 'callProvided', PRINCIPAL, CODE, 'add', [2, 40], 5_000)
      check(`calls are still answered, by a Worker of their own (${JSON.stringify(added)})`, added.ok && added.value === 42)
      check(`two Workers in all: one for calls and one for the background run (${String(await workersOf(running))})`, await workersOf(running) === 2)

      await delay(NO_RESTART_WITHIN_MS)
      const after = await lifetimeOf(running, PRINCIPAL)
      check(`a component with nothing to run in the background is not restarted and is not failing (${JSON.stringify(after)})`,
        after.state === 'running' && after.failing === undefined && await workersOf(running) === 2)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

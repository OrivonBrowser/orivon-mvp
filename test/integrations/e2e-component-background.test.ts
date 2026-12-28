// A component whose integration asked for Background execution. The browser starts its host with no tab of the site open, the host's
// document starts the component's second instance beside the one that serves calls (a Worker of its own, which the committed logic
// component has nothing to run in), and calls are still answered by the first. The logic component exports no background run, so
// the second instance is started, found to have nothing to run, and left stopped: no ending is counted and the integration is well.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-component-background.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { BACKGROUND_GRANT_ID } from '../../src/standards/risk-table.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { componentLogicIntegrations, componentLogicSiteFiles } from '../apps/integrations/component-logic/site.mjs'
import { COMPONENT_BACKGROUND_SITE, componentBackgroundSiteFiles } from '../apps/integrations/component-background/site.mjs'
import { seam } from './channel-support.js'
import { integrationCardsOf, lifetimeOf, liveHosts, openNetworks, reaches } from './lifetime-support.js'

const SITE = 'component-logic.eth'
const ORIGIN = `https://${SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'calc') ?? ''
const CODE = 'CALC_0_1@component-logic.eth'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
/** Long enough for the first restart of a run that ended (one second) to have come, if one had. */
const NO_RESTART_WITHIN_MS = 3_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Answer = { ok: true, value: unknown } | { ok: false, code: unknown, message: string }

/** The Workers of a component's host; none when no host runs, which the seam reports as an error. */
const workersAt = async (app: ElectronApplication, principal: string): Promise<number> => await seam<number>(app, 'componentWorkers', principal).catch(() => 0)
const workersOf = async (app: ElectronApplication): Promise<number> => await workersAt(app, PRINCIPAL)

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
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      const kept = profileOf(app)
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`)
      if (installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify(installed)}`)

      await closeElectron(app, { keepProfile: true })
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE), reuse: kept })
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

      const page = await openIntegrations(running, findChrome(running))
      const setBackground = async (on: boolean): Promise<unknown> => await page.evaluate(async ([id, grant, value]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'setGrant', id, grant, on: value }), [`${ORIGIN}#calc`, BACKGROUND_GRANT_ID, on] as const)
      const off = await setBackground(false)
      check(`switching Background execution off in the Integrations page ends the host and both Workers without a restart (${JSON.stringify(off)})`,
        await waitFor(async () => !(await liveHosts(running)).includes(PRINCIPAL) && await workersOf(running) === 0, 15_000))
      const on = await setBackground(true)
      check(`and switching it on starts the host again, with its background Worker, before any call (${JSON.stringify(on)})`,
        await waitFor(async () => (await liveHosts(running)).includes(PRINCIPAL) && await workersOf(running) === 1, 15_000))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

const TICK_ORIGIN = `https://${COMPONENT_BACKGROUND_SITE}`
const TICK = integrationPrincipal(TICK_ORIGIN, 'tick') ?? ''
const tickWorkers = async (app: ElectronApplication): Promise<number> => await workersAt(app, TICK)

it('a real component whose background run ends is started again after one second and then two, and the third ending makes the integration failing and stops it', async () => {
  await runPhase('component-background-ends', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[component-background-ends] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const rig = await startRig({ v1: await withDeclaredTree(componentBackgroundSiteFiles()) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [COMPONENT_BACKGROUND_SITE]: 'v1' }, owners: ownedByPublisher(COMPONENT_BACKGROUND_SITE) })
      const kept = profileOf(app)
      const installed = await seam<{ outcome: string }>(app, 'install', `${TICK_ORIGIN}/`)
      if (installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify(installed)}`)

      await closeElectron(app, { keepProfile: true })
      const startedAt = Date.now()
      app = await launchPhase(rig, { names: { [COMPONENT_BACKGROUND_SITE]: 'v1' }, owners: ownedByPublisher(COMPONENT_BACKGROUND_SITE), reuse: kept })
      const running = app

      const failed = await reaches(running, TICK, ['failed'], 60_000)
      const failedAfter = Date.now() - startedAt
      check(`the run ended three times, each counted, and the integration is failing (${JSON.stringify(failed)}, ${String(failedAfter)} ms from the launch)`, failed?.failing?.strikes === 3 && failed.failing.kind === 'crash')
      const log = mainOutput(running)
      check('the main process says the run ended', (log.match(/its background run ended/g) ?? []).length >= 3, String((log.match(/its background run ended/g) ?? []).length))
      check('and the host was put to sleep with both of its instances', await waitFor(async () => !(await liveHosts(running)).includes(TICK) && await tickWorkers(running) === 0, 15_000))
      await delay(4_000)
      check('and nothing starts it again meanwhile', !(await liveHosts(running)).includes(TICK))

      const popup = await openNetworks(running)
      await waitFor(async () => (await integrationCardsOf(popup)).length > 0)
      const cards = await integrationCardsOf(popup)
      check(`the Available networks popup has a card for it (${JSON.stringify(cards)})`, cards.some((card) => card.name === 'Tick' && card.state === 'Failing: stopped 3 times'))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

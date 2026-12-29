// A site brings a standard of its own and an integration that answers it, the person adds both with one press, and another site asks for the standard with `orivon.use`.
// With the publisher of the site proven, the question of the asking site is the only thing left between the press and an answer: no switch in Settings has to be found.
// With the publisher not proven, both are added and held off: the browser says so at once, the asking site gets no handle and no question, and once the person has pressed
// Review and Accept beside each in Available networks the same ask is answered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-installed-standard-used-by-site.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { METER_CODE, METER_SITE, meterSiteBundle } from '../apps/integrations/meter-site/site.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { openSite } from './code-support.js'
import { outcome, siteGrants } from './install-seam-support.js'
import { openNetworks } from './lifetime-support.js'
import { askUse, askUseTracked, callCode } from './use-support.js'

const ORIGIN = `https://${METER_SITE}`
const STANDARD = `${ORIGIN}#meter-standard`
const NODE = `${ORIGIN}#meter`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const rigOf = async (): Promise<Rig> => await startRig({ v1: await withDeclaredTree(meterSiteBundle()) }, {})

/** The person's one press on 'Add to browser' for the standard and the node that answers it. */
async function addBoth (app: ElectronApplication): Promise<void> {
  await app.evaluate((_, [url, ids]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string, ids: readonly string[]) => void } }).__orivonDevIntegrationInstall.install(url, ids)
  }, [`${ORIGIN}/`, ['meter-standard', 'meter']] as const)
  await answerQuestion(app, 'Add to browser', 90_000)
}

/** Asks for the standard from the site, allows it in the site's question and calls it. */
async function useAllowed (app: ElectronApplication, site: AppServer, view: Page): Promise<{ readonly handles: unknown, readonly answer: unknown }> {
  const asked = askUseTracked(site, view, [METER_CODE])
  await answerQuestion(app, 'Allow on this site', 30_000)
  return { handles: await asked.outcome, answer: await callCode(site, view, METER_CODE, 'free', []) }
}

it('[app:installed-standard-used-with-no-further-switch] a standard a person added with the integration that answers it is used by a site that asks, with nothing to switch on', async () => {
  await runPhase('installed-standard-used', async (check) => {
    const rig = await rigOf()
    let app: ElectronApplication | undefined
    const sites: AppServer[] = []
    try {
      app = await launchPhase(rig, { names: { [METER_SITE]: 'v1' }, owners: ownedByPublisher(METER_SITE) })
      await stubNativeDialogs(app)
      await addBoth(app)
      const added = await outcome(app, 1)
      check(`one press added the standard and its node (${JSON.stringify(added.ids)})`, added.outcome === 'installed' && added.ids?.includes(STANDARD) === true && added.ids.includes(NODE))
      check('and nothing more was said or asked', await questionGone(app))
      const { site, view } = await openSite(app, findChrome(app), 'standard-asker')
      sites.push(site)
      const used = await useAllowed(app, site, view)
      check(`the site has its handle (${JSON.stringify(used.handles)})`, JSON.stringify(used.handles).includes(`"code":"${METER_CODE}"`))
      check(`and the integration answers it (${JSON.stringify(used.answer)})`, JSON.stringify(used.answer) === '{"value":1}')
    } finally {
      for (const site of sites) await site.close()
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:install-says-when-the-publisher-is-not-proven] what was added from a site whose publisher is not proven is said to be off, and is used once the person accepts it', async () => {
  await runPhase('installed-standard-held', async (check) => {
    const rig = await rigOf()
    let app: ElectronApplication | undefined
    const sites: AppServer[] = []
    try {
      // A fixture name with no owner answers its records as not proven.
      app = await launchPhase(rig, { names: { [METER_SITE]: 'v1' } })
      await stubNativeDialogs(app)
      await addBoth(app)
      expect(await waitFor(async () => siteGrants(profileOf(app as ElectronApplication), ORIGIN).length === 2, 60_000), 'both were recorded').toBe(true)
      const panel = await waitQuestion(app, 60_000)
      const said = await readQuestion(panel)
      check(`the browser says that what was added is off, names it and says where to accept it (${said.title}: ${said.message})`, said.title === 'Added, but not on yet' && ['could not prove who publishes', 'Metered tokens standard', 'Meter node', 'Available networks', 'Review'].every((words) => said.message.includes(words)))
      await answerQuestion(app, 'OK')
      check('the install itself is an install', (await outcome(app, 1)).outcome === 'installed')
      check('each record says it waits for its publisher', siteGrants(profileOf(app), ORIGIN).every((record) => record.stopped?.reason === 'not-recorded'))
      const before = await openSite(app, findChrome(app), 'standard-asker-held')
      sites.push(before.site)
      check('a site that asks gets no handle, and no question is drawn', JSON.stringify(await askUse(before.site, before.view, [METER_CODE])) === '{"handles":[null]}' && await questionGone(app))
      const userData = profileOf(app)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The publisher can be proven now: the person accepts it beside each integration.
      app = await launchPhase(rig, { names: { [METER_SITE]: 'v1' }, owners: ownedByPublisher(METER_SITE), reuse: userData })
      await stubNativeDialogs(app)
      const running = app
      for (const id of [STANDARD, NODE]) {
        const popup = await openNetworks(running)
        await popup.locator(`.integration-card[data-id="${id}"] .review-integration`).click()
        const review = await readQuestion(await waitQuestion(running, 60_000))
        check(`Review of ${id} asks to accept the publisher (${review.title})`, review.title.startsWith('Accept the new publisher of ') && review.facts.some((fact) => fact === 'Was: not recorded'))
        await answerQuestion(running, 'Accept')
        check(`${id} no longer waits`, await waitFor(async () => siteGrants(profileOf(running), ORIGIN).find((record) => `${ORIGIN}#${record.declarationId}` === id)?.stopped === undefined, 60_000))
      }
      const after = await openSite(running, findChrome(running), 'standard-asker-accepted')
      sites.push(after.site)
      const used = await useAllowed(running, after.site, after.view)
      check(`the same ask is answered now (${JSON.stringify(used)})`, JSON.stringify(used.answer) === '{"value":1}')
    } finally {
      for (const site of sites) await site.close()
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, QA_TEST_TIMEOUT_MS * 3)

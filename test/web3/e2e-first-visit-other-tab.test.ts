// A published app's first visit with a second tab of the same site open as an ordinary website: once the app is let in, no page of
// the origin is left running the website's document, the second tab's website renderer is ended by the shell before the app is served,
// and the tab the visit sends in is never left without a renderer (no crashed-tab card). Both pages are ordinary pages of the fixture.
// Driven through the test seam's gateway.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { runCommand } from '../support/auth-support.js'
import { cardSamples, endsSoFar, pagesOfOrigin, savedGrants, watchEnds, withDeclaredTree } from './first-visit-support.js'
import type { OriginPage } from './first-visit-support.js'

const files = (name: string, id: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
  'app.js': 'document.body.dataset.app = "ran"',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name, version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 180_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const describePage = (page: OriginPage): string => `#${String(page.id)} ${page.crashed ? 'crashed' : JSON.stringify(page.facts)}`
const showsWebsite = (page: OriginPage): boolean => page.facts?.ran === 'ran' && !page.facts.hasProcess
const showsApp = (page: OriginPage): boolean => !page.crashed && page.facts?.ran === 'ran' && page.facts.hasProcess

it('[app:first-visit-leaves-no-page-of-the-website-running] ends the website\'s renderer in a second tab before the app is served and shows the app there, and never leaves the tab it sends in without a renderer', async () => {
  await runPhase('first-visit-other-tab', async (check) => {
    const gateway = await startFixtureGateway({ allowed: await withDeclaredTree(files('Allowed app', 'first.visit.other.tab')) })
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      const root = gateway.roots['allowed']!
      const origin = `https://${root}.ipfs.orivon`
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_GATEWAYS: gateway.url, ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      const running = app
      await stubNativeDialogs(running)
      await watchEnds(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      // 1. The first tab visits the site and is asked; a second tab opens the same site beside it, both as ordinary websites.
      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      await waitQuestion(running, 60_000)
      await waitFor(async () => (await pagesOfOrigin(running, origin)).some(showsWebsite), 30_000)
      await chrome.evaluate((address: string) => { (window as unknown as { orivonShell: { newTab: (url: string) => void } }).orivonShell.newTab(address) }, `ipfs://${root}`)
      let before = [] as OriginPage[]
      await waitFor(async () => { before = await pagesOfOrigin(running, origin); return before.length === 2 && before.every(showsWebsite) }, 30_000)
      check(`two tabs show the website's page, with no Node globals (${before.map(describePage).join('; ')})`, before.length === 2 && before.every(showsWebsite))
      const [entering, second] = before
      // The first tab asks again once it is in front.
      await runCommand(chrome, 'tab.previous')
      await waitQuestion(running, 30_000)

      // 2. Grant all: the second tab's website is ended before the app is served, then both tabs show the app.
      await answerQuestion(running, 'Grant all')
      const opened = await waitForTab(chrome, { address: `ipfs://${root}/`, title: 'Allowed app' }, 60_000)
      check(`the app opened in the tab the visit sent in (${JSON.stringify(opened.info)})`, opened.ok)
      let after = [] as OriginPage[]
      await waitFor(async () => { after = await pagesOfOrigin(running, origin); return after.length === 2 && after.every(showsApp) }, 60_000)
      await delay(ABSENCE_SETTLE_MS)
      after = await pagesOfOrigin(running, origin)
      check(`both tabs show the app's document, as app tabs with the Node globals (${after.map(describePage).join('; ')})`, after.length === 2 && after.every(showsApp))
      check(`no page of the origin shows the website's document (${after.map(describePage).join('; ')})`, !after.some(showsWebsite))
      const ends = await endsSoFar(running)
      check(`the shell ended the renderer of the second tab's website, and of no other page (${JSON.stringify(ends)})`, ends.length >= 1 && ends.every((end) => end.id === second?.id))
      check(`the tab the visit sent in never lost its renderer (${JSON.stringify(ends)})`, !ends.some((end) => end.id === entering?.id))
      check(`the sad-tab card was never open (${String(await cardSamples(running))} looks)`, (await cardSamples(running)) === 0)
      check('its grants are saved', savedGrants(userData, origin).includes('fs'))
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

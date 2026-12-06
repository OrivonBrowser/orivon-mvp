// Adding what a site brings, from the site's own info popover, ends in a row that says so. A site published to the fixture gateway brings
// one integration; its popover lists it under 'Brings its own' with an Add to browser button. Cancel on the install question keeps the
// button, and nothing says Added. Add to browser installs it, and the popover read afterwards shows the row as Added, a mark that cannot be
// pressed, with an Open link: the link opens the integration's own card in Integrations, whose Updates section names the version the site's
// manifest wrote and, on a line of its own, the declaration the person accepted. A popover opened once more still reads Added, as the
// row comes from what the browser holds and not from the press. The site is the fixture of test/apps/integrations/score-site/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-info-added.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'
import { runCommand } from '../support/auth-support.js'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { settingsPage } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { closeSiteInfo, openSiteInfo } from './use-support.js'

const NAME = 'Site search'
const VERSION = '1.2.3'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const heldIds = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() =>
  ((globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string, builtIn?: boolean }> } }).__orivonDevIntegrations.entries()).filter((entry) => entry.builtIn !== true).map((entry) => entry.id))

/** The rows the popover lists under 'Brings its own', as the person reads them: the name and type, the button's words, and whether it can be pressed, and the Open link's words. */
async function bringsRows (popup: Page): Promise<Array<{ words: string, button: string, pressable: boolean, open: string | null, label: string | null }>> {
  await popup.click('#uses-summary')
  await popup.waitForSelector('#brings-list')
  return await popup.locator('#brings-list .brings-row').evaluateAll((rows) => rows.map((row) => ({
    words: `${row.querySelector('.brings-name')?.textContent ?? ''}${row.querySelector('.brings-type')?.textContent ?? ''}`,
    button: row.querySelector('.brings-add')?.textContent ?? '',
    pressable: row.querySelector('.brings-add')?.hasAttribute('disabled') === false,
    open: row.querySelector('.brings-open')?.textContent ?? null,
    label: row.querySelector('.brings-add')?.getAttribute('aria-label') ?? null
  })))
}

it('a row of what a site brings reads Added with an Open link once its install is done, Open lands on the integration\'s card, and a popover opened again still reads Added', async () => {
  await runPhase('site-info-added', async (check) => {
    const gateway = await startFixtureGateway({ site: await withDeclaredTree(scoreSiteFiles({ scoreAddress: 'provider.example', feedUrl: 'ipfs://unused', declare: ['search'], version: VERSION })) })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_GATEWAYS: gateway.url, ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      const running = app
      await stubNativeDialogs(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      // ---- 1. the site is open: its popover offers the integration with a button ----
      const root = gateway.roots['site']!
      const origin = `https://${root}.ipfs.orivon`
      const registryId = `${origin}#search`
      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      const entered = await waitForTab(chrome, { address: `ipfs://${root}/`, title: 'Score site' }, 60_000)
      check(`the site opened with no question (${JSON.stringify(entered.info)})`, entered.ok && await questionGone(running))
      const popup = await openSiteInfo(running, chrome)
      check('the main page says what the site brings', await popup.locator('#uses-summary').textContent() === 'Brings 1 integration of its own')
      const offered = await bringsRows(popup)
      check(`the row has the button and no Open link (${JSON.stringify(offered)})`, offered.length === 1 && offered[0]?.button === 'Add to browser' && offered[0].pressable && offered[0].open === null && offered[0].words.startsWith(NAME))
      const typeWords = offered[0]?.words.slice(NAME.length).replace(/^\s*·\s*/, '') ?? ''

      // ---- 2. Cancel keeps the button: nothing was added, nothing says Added ----
      await popup.locator('#brings-list .brings-add').click()
      const asked = await waitQuestion(running, 60_000)
      await asked.waitForSelector('.q:not(.arming)')
      const question = await readQuestion(asked)
      check(`the install question offers Add to browser (${question.title}, ${JSON.stringify(question.buttons)})`, question.buttons.includes('Add to browser'))
      await answerQuestion(running, 'Cancel')
      check('Cancel adds nothing', await waitFor(async () => await questionGone(running), 15_000) && !(await heldIds(running)).includes(registryId))
      // The question takes the focus and the popover closes with it, so the person opens it again.
      const second = await openSiteInfo(running, chrome)
      const kept = await bringsRows(second)
      check(`after Cancel the row still has its button and no Open link (${JSON.stringify(kept)})`, kept.length === 1 && kept[0]?.button === 'Add to browser' && kept[0].pressable && kept[0].open === null)

      // ---- 3. Add to browser: the row reads Added, which cannot be pressed, and says Open ----
      await second.locator('#brings-list .brings-add').click()
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Add to browser')
      check('the integration is added', await waitFor(async () => (await heldIds(running)).includes(registryId), 60_000))
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      const third = await openSiteInfo(running, chrome)
      const added = await bringsRows(third)
      check(`the row reads Added, which cannot be pressed, with an Open link (${JSON.stringify(added)})`, added.length === 1 && added[0]?.button === 'Added' && !added[0].pressable && added[0].open === 'Open')
      check(`and a screen reader hears the same (${added[0]?.label})`, added[0]?.label === `Added: ${NAME}, ${typeWords}`)
      check('the main page still says what the site brings', await third.locator('#uses-summary').textContent() === 'Brings 1 integration of its own')

      // ---- 4. Open lands on the integration's card, which names the manifest's version and the declaration ----
      await third.locator('#brings-list .brings-open').click()
      check('Settings opens on the integration\'s card', await waitFor(() => settingsPage(running)?.url().includes('/integrations/entry/') === true, 30_000))
      const card = settingsPage(running) as Page
      await card.waitForSelector('#section-updates')
      check(`the card is the integration's own (${await card.locator('h2.type-title').textContent()})`, await card.locator('h2.type-title').textContent() === NAME)
      const updates = await card.locator('#section-updates p').allTextContents()
      check(`its Updates section names the manifest's version over the declaration (${JSON.stringify(updates)})`, updates.length === 2 && new RegExp(`^Version ${VERSION.replaceAll('.', '\\.')} · added \\d{1,2} \\w{3} \\d{4}$`).test(updates[0] ?? '') && /^Declaration [0-9a-f]{8}$/.test(updates[1] ?? ''))

      // ---- 5. back on the site, a popover opened afresh still reads Added: the row comes from what the browser holds ----
      await runCommand(chrome, 'tab.previous')
      const back = await waitForTab(chrome, { address: `ipfs://${root}/`, title: 'Score site' }, 30_000)
      check(`the site's tab is in front again (${JSON.stringify(back.info)})`, back.ok)
      const last = await openSiteInfo(running, chrome)
      const again = await bringsRows(last)
      check(`it still reads Added, with its Open link (${JSON.stringify(again)})`, again.length === 1 && again[0]?.button === 'Added' && !again[0].pressable && again[0].open === 'Open')
      await closeSiteInfo(running, last)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      await gateway.close()
    }
  })
}, QA_TEST_TIMEOUT_MS * 2)

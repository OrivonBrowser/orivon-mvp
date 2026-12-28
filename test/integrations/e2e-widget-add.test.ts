// Adding a widget a Web3site offers, from the site's own info popover. A site published to the fixture gateway offers two widgets in its
// manifest; its popover lists each under 'Brings its own' with the word Widget and an Add to browser button. Pressing it draws one
// low-risk question that names the widget and the site (Not now adds nothing), and Add keeps a row of the dashboard type that no
// dashboard choice takes: a new tab still opens Orivon's own, the dashboard choice is not offered it, the popover then reads Added on its row,
// the Integrations page draws it under a heading of its own, and its Remove takes it away. The site is the fixture of test/apps/integrations/widget-fixture/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-widget-add.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { isDashboardChoice } from '../../src/integrations/registry-model.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { widgetSiteFiles } from '../apps/integrations/widget-fixture/site.mjs'
import { runCommand } from '../support/auth-support.js'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { openIntegrations, namesUnder } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { closeSiteInfo, openSiteInfo } from './use-support.js'

interface Row { id: string, key: string, type: string, state: string, origin?: string, widget?: { id: string, name: string, entry: string } }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const widgetRows = async (app: ElectronApplication): Promise<Row[]> => await app.evaluate(() =>
  ((globalThis as unknown as { __orivonDevIntegrations: { entries: () => Row[] } }).__orivonDevIntegrations.entries()).filter((entry) => entry.widget !== undefined))

/** The rows a new tab could open: the dashboards, but a widget and a package's own page (one a fresh profile holds from its first start), which a new tab never opens. */
const dashboardRows = async (app: ElectronApplication): Promise<Row[]> => (await app.evaluate(() =>
  ((globalThis as unknown as { __orivonDevIntegrations: { entries: () => Row[] } }).__orivonDevIntegrations.entries()).filter((entry) => entry.type === 'dashboard' && entry.widget === undefined))).filter((entry) => isDashboardChoice({ type: 'dashboard', key: entry.key }))

/** The rows the popover lists under 'Brings its own', as the person reads them. */
async function bringsRows (popup: Page): Promise<string[]> {
  await popup.click('#uses-summary')
  await popup.waitForSelector('#brings-list')
  return await popup.locator('#brings-list .brings-row').evaluateAll((rows) => rows.map((row) => `${row.querySelector('.brings-name')?.textContent ?? ''}${row.querySelector('.brings-type')?.textContent ?? ''}|${row.querySelector('.brings-add')?.textContent ?? ''}`))
}

it('[app:widgets-0-1-lists-added-widgets] a widget a site brings is added from its popover after one low-risk question, becomes no dashboard, and is removed with its row', async () => {
  await runPhase('widget-add', async (check) => {
    const gateway = await startNamedGateway({ site: await withDeclaredTree(widgetSiteFiles()) })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway), ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      const running = app
      await stubNativeDialogs(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      // ---- 1. the site is open: its popover lists what it brings, a widget with the word Widget ----
      const root = gateway.roots['site']!
      const origin = `https://${root}.ipfs.orivon`
      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      const entered = await waitForTab(chrome, { address: `ipfs://${root}/`, title: 'Widgets site' }, 60_000)
      check(`the site opened with no question (${JSON.stringify(entered.info)})`, entered.ok && await questionGone(running))
      const popup = await openSiteInfo(running, chrome)
      check('the main page says what the site brings', await popup.locator('#uses-summary').textContent() === 'Brings 2 widgets of its own')
      const listed = await bringsRows(popup)
      check(`both widgets are listed with the word Widget and a button (${JSON.stringify(listed)})`, listed.join('/') === 'Weather · Widget|Add to browser/Clock · Widget|Add to browser')

      // ---- 2. Not now adds nothing; the question names the widget and the site ----
      await popup.locator('#brings-list .brings-row', { hasText: 'Weather' }).locator('.brings-add').click()
      const asked = await waitQuestion(running, 60_000)
      await asked.waitForSelector('.q:not(.arming)')
      const question = await readQuestion(asked)
      check(`the question names the widget and the site (${question.title})`, question.title.startsWith('Show Weather from ') && question.title.endsWith(' on your new tab?'))
      check(`it is a low-risk question with a Not now and an Add (${JSON.stringify(question.buttons)})`, question.buttons.join('|') === 'Not now|Add')
      await answerQuestion(running, 'Not now')
      check('Not now adds nothing', await waitFor(async () => await questionGone(running), 15_000) && (await widgetRows(running)).length === 0)

      // ---- 3. Add keeps one row of the dashboard type, on, with the widget as the site declared it ----
      // The question takes the focus and the popover closes with it, so the person opens it again.
      const second = await openSiteInfo(running, chrome)
      check('after Not now the popover still offers both widgets', (await bringsRows(second)).join('/') === 'Weather \u00b7 Widget|Add to browser/Clock \u00b7 Widget|Add to browser')
      await second.locator('#brings-list .brings-row', { hasText: 'Weather' }).locator('.brings-add').click()
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Add')
      check('the widget is added', await waitFor(async () => (await widgetRows(running)).length === 1, 30_000))
      const [row] = await widgetRows(running)
      check(`its row is keyed to the site and the widget, on, of the dashboard type (${JSON.stringify(row)})`, row?.id === `${origin}#widget:weather` && row.key === 'widget:weather' && row.type === 'dashboard' && row.state === 'on' && row.origin === origin && row.widget?.entry === 'widgets/weather.html')
      const still = await dashboardRows(running)
      check(`the dashboard a new tab opens is still Orivon's own (${JSON.stringify(still.map((each) => `${each.id}:${each.state}`))})`, still.length === 1 && still[0]?.id === 'builtin:newtab' && still[0].state === 'on')
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      const again = await openSiteInfo(running, chrome)
      const remaining = await bringsRows(again)
      check(`the popover reads Added on the widget that was added, and still offers the other (${JSON.stringify(remaining)})`, remaining.join('/') === 'Weather \u00b7 Widget|Added/Clock \u00b7 Widget|Add to browser')
      const addedRow = again.locator('#brings-list .brings-row', { hasText: 'Weather' })
      check('the Added mark cannot be pressed and an Open link follows it', await addedRow.locator('.brings-add').isDisabled() && await addedRow.locator('.brings-open').textContent() === 'Open' && await again.locator('#brings-list .brings-open').count() === 1)
      await closeSiteInfo(running, again)

      // ---- 4. the Integrations page draws it under a heading of its own and offers it no dashboard choice ----
      const page = await openIntegrations(running, chrome, '/type/dashboard')
      check('the dashboard list draws the widget under a heading of its own', await waitFor(async () => (await namesUnder(page, 'Widget on a new tab · Weather')).join() === 'Weather', 20_000))
      check('and offers no choice of dashboard, since the widget is not one', await page.locator('input[name="dashboard-choice"]').count() === 0)

      // ---- 5. removing the row takes the widget away and leaves the site's other widget to add ----
      await running.evaluate((_, id) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id) }, `${origin}#widget:weather`)
      check('the widget is removed', await waitFor(async () => (await widgetRows(running)).length === 0, 30_000))
      // The row leaves the list before the removal has finished its own cleanup, so its outcome is waited for, not read at once.
      const removalsSoFar = async (): Promise<Array<{ ok: boolean }>> => await running.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { removals: Array<{ ok: boolean }> } }).__orivonDevIntegrationInstall.removals)
      await waitFor(async () => (await removalsSoFar()).length > 0, 30_000)
      const removals = await removalsSoFar()
      check(`the removal succeeded (${JSON.stringify(removals)})`, removals.length === 1 && removals[0]?.ok === true)
      // The Integrations page is a tab of its own, with no site popover: back to the site's tab for it.
      await runCommand(chrome, 'tab.previous')
      const back = await waitForTab(chrome, { address: `ipfs://${root}/`, title: 'Widgets site' }, 30_000)
      check(`the site's tab is in front again (${JSON.stringify(back.info)})`, back.ok)
      const last = await openSiteInfo(running, chrome)
      check('and the popover offers both widgets again', (await bringsRows(last)).join('/') === 'Weather · Widget|Add to browser/Clock · Widget|Add to browser')
      await closeSiteInfo(running, last)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      await gateway.close()
    }
  })
}, QA_TEST_TIMEOUT_MS * 2)

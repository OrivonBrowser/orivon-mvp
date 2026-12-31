// The tunnels are one list in the person's order, on Integrations > Tunnel: the tunnel button's panel and Settings > Tunnels read it. A tunnel the person adds lands on top, a row moves, and a row switched off
// leaves the panel until it is switched on again; none of this writes the Default tunnel (`network.route.kind`). The panel's Open GUI opens the page of a tunnel whose package has one. The added tunnel is a folder
// loaded from this computer (test/apps/integrations/relay-tunnel/); the other installed one is the tunnel a fresh profile starts with, read by its own name from the page.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-list.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { refusingRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/refusing-site.mjs'
import { assertNoElectronSurvivors, profileDirOf } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations, pressRowMenu } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, stubNativeDialogs } from '../support/question-support.js'
import { activeTabInfo, delay, waitFor } from '../support/smoke-helpers.mjs'
import { addButton, cardOf, openQuestion, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const SOCKS5 = 'Your own SOCKS5 address'
const PROXY = 'Your proxy'
const RELAY = 'Refusing relay'

it('[tunnel-list] the tunnels keep the person\'s order, the newest on top, each with a switch, and the panel follows and opens a tunnel\'s page', async () => {
  const web = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>plain</title><body>plain</body>') })
  await new Promise<void>((resolve) => { web.listen(0, '127.0.0.1', resolve) })
  // A name no tunnel is asked for, resolved to this machine: the tunnel button needs a page that is not a loopback address.
  const address = `http://plain.test:${String((web.address() as AddressInfo).port)}/`
  const folder = siteFolder('tunnel-list-relay', refusingRelayTunnelSiteFiles())
  const { app, chrome } = await launchShell({ args: ['--host-resolver-rules=MAP plain.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    await runPhase('tunnel list', async (check) => {
      const saved = (): unknown => {
        try { return (JSON.parse(readFileSync(join(profileDirOf(app) as string, 'settings.json'), 'utf8')) as { values?: Record<string, unknown> }).values?.['network.route.kind'] } catch { return undefined }
      }
      const listPage = async (): Promise<Page> => {
        const page = await openIntegrations(app, chrome, '/type/tunnel')
        await delay(800)
        return page
      }
      const row = (page: Page, name: string) => page.locator('.irow', { has: page.getByRole('button', { name: `More for ${name}` }) })
      /** The rows of Integrations > Tunnel, in the order drawn, each with its switch and what else its controls hold. */
      const listed = async (): Promise<Array<{ name: string, on: boolean, grip: boolean, offersDefault: boolean }>> => {
        const page = await listPage()
        return await page.locator('.irow').evaluateAll((els) => els.map((el) => ({
          name: el.querySelector('button[aria-label^="More for "]')?.getAttribute('aria-label')?.slice('More for '.length) ?? '?',
          on: (el.querySelector('.switch input') as HTMLInputElement | null)?.checked === true,
          grip: el.querySelector('.drag-grip') !== null,
          offersDefault: el.querySelector('.default-badge') !== null || /Make default/.test(el.textContent ?? '')
        })))
      }
      const popup = (): Page | undefined => app.windows().find((window) => window.url().includes('/site-info/') && !window.isClosed())
      const openPanel = async (): Promise<Page> => {
        await chrome.click('.tab >> nth=0')
        await delay(500)
        await chrome.click('#tunnel-btn')
        await waitFor(() => popup() !== undefined)
        const panel = popup() as Page
        await panel.waitForSelector('#tunnel-switch-socks5, #tunnel-tab-browser')
        return panel
      }
      const closePanel = async (): Promise<void> => {
        await chrome.click('#tunnel-btn')
        await waitFor(() => popup() === undefined)
        await delay(300)
      }
      const namesIn = async (panel: Page): Promise<string[]> => await panel.locator('.tunnel-row[data-tunnel] .tunnel-label').allTextContents()
      /** The names the tunnel button lists, on This tab and on Browser-wide. */
      const offered = async (): Promise<{ tab: string[], browser: string[] }> => {
        const panel = await openPanel()
        await delay(500)
        const tab = await namesIn(panel)
        await panel.click('#tunnel-tab-browser')
        await delay(500)
        const browser = await namesIn(panel)
        await closePanel()
        return { tab, browser }
      }
      const settingsTunnels = async (): Promise<{ names: string[], chosen: string, offersDefault: boolean }> => {
        const page = await openSettings(app, chrome, '/tunnels')
        await page.waitForSelector('#row-route-kind select')
        const chosen = await page.locator('#row-route-kind select').inputValue()
        const names = await page.locator('#row-route-kind select option').allTextContents()
        return { names, chosen, offersDefault: await page.getByRole('button', { name: /Make default/ }).count() > 0 }
      }
      const panelName = (name: string): string => name === SOCKS5 ? PROXY : name
      const same = (a: readonly string[], b: readonly string[]): boolean => a.join('|') === b.join('|')
      const panelFollows = async (label: string, names: readonly string[]): Promise<void> => {
        const panel = await offered()
        const expected = names.map(panelName)
        check(label, same(panel.tab, expected) && same(panel.browser, expected), JSON.stringify({ panel, expected }))
      }

      // The first tab is on a plain page, so the tunnel button has a page to speak of.
      await clickAddressBarRetrying(chrome, address)
      await waitFor(async () => String((await activeTabInfo(chrome)).address ?? '') === address, 30_000)
      const before = await listed()
      const first = before[0]?.name ?? '?'
      check('a fresh profile lists the tunnel it starts with above the person\'s own address', before.length === 2 && before[1]?.name === SOCKS5 && first !== SOCKS5, JSON.stringify(before))
      const defaultBefore = (await settingsTunnels()).chosen

      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const unpacked = await openUnpacked(app, chrome)
      await addButton(unpacked).click()
      await openQuestion(app, unpacked)
      await answerQuestion(app, 'Add to browser')
      check('the folder is loaded', await waitFor(async () => await cardOf(unpacked, 'tunnel-list-relay').count() === 1, 60_000))

      const added = await listed()
      const names = added.map((each) => each.name)
      check('the tunnel just added is on top, the others as they were', same(names, [RELAY, first, SOCKS5]), JSON.stringify(added))
      check('every row has a grip and a switch that is on, and none offers to be made the default', added.every((each) => each.grip && each.on && !each.offersDefault), JSON.stringify(added))
      await panelFollows('the panel lists them in the page\'s order', names)
      const settings = await settingsTunnels()
      check('Settings lists them in the same order, with no Make default, and adding one left the Default tunnel as it was', same(settings.names.map((name) => names.find((each) => name.startsWith(each)) ?? name), names) && !settings.offersDefault && settings.chosen === defaultBefore, JSON.stringify({ settings, defaultBefore }))

      const page = await listPage()
      await pressRowMenu(row(page, SOCKS5))
      await page.locator('.row-menu .row-menu-item', { hasText: 'Move to top' }).click()
      await delay(1_000)
      const moved = (await listed()).map((each) => each.name)
      check('Move to top puts the person\'s own address first', same(moved, [SOCKS5, RELAY, first]), JSON.stringify(moved))
      await panelFollows('the panel follows the move', moved)

      const flip = async (name: string): Promise<void> => {
        const list = await listPage()
        await row(list, name).locator('.switch').click()
        await delay(1_500)
      }
      for (const name of [RELAY, SOCKS5]) {
        await flip(name)
        const off = await listed()
        check(`${name} switched off stays in the list, off`, off.find((each) => each.name === name)?.on === false, JSON.stringify(off))
        await panelFollows(`${name} switched off is not in the panel`, moved.filter((each) => each !== name))
        await flip(name)
        await panelFollows(`${name} switched on again is back in its place`, moved)
      }
      check('no move and no switch wrote the Default tunnel', saved() === undefined && (await settingsTunnels()).chosen === defaultBefore, String(saved()))

      const panel = await openPanel()
      check('a tunnel with no page, and the person\'s own address, have no Open GUI', await panel.locator('#tunnel-open-socks5').count() === 0 && await panel.getByRole('button', { name: `Open GUI of ${RELAY}` }).count() === 0)
      const pill = panel.getByRole('button', { name: `Open GUI of ${first}` })
      const [pillBox, switchBox] = [await pill.boundingBox(), await panel.locator('.tunnel-row', { has: pill }).getByRole('switch').boundingBox()]
      const middle = (box: { y: number, height: number }): number => box.y + box.height / 2
      check('Open GUI is one line of text beside the row\'s switch, before it', await pill.textContent() === 'Open GUI' && pillBox !== null && switchBox !== null && pillBox.height < 32 && pillBox.x + pillBox.width <= switchBox.x && Math.abs(middle(pillBox) - middle(switchBox)) <= 2, JSON.stringify({ pillBox, switchBox }))
      await pill.click()
      check('Open GUI opens the tunnel\'s page in a tab and closes the panel', await waitFor(async () => String((await activeTabInfo(chrome)).address ?? '').startsWith('orivon://integrations/GUI/') && popup() === undefined, 30_000), String((await activeTabInfo(chrome)).address))
    })
  } finally {
    await app.close().catch(() => {})
    folder.dispose()
    await new Promise<void>((resolve) => { web.close(() => { resolve() }); web.closeAllConnections() })
  }
}, 12 * QA_TEST_TIMEOUT_MS)

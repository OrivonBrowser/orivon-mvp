// The ENS package declares eth.limo (and eth.link) as gateways of its names, so a `<name>.eth.limo` address opens as `<name>.eth` in the real shell: typed, followed as a link
// in the same tab or a new one, reached by a server redirect, and again through the web-request path when a tab holding a gateway address reloads after the setting is turned on.
// A gateway address inside a page's own frame, the gateway's own hosts, a name the verifier cannot load (the ENS row switched off), and the setting off all stay as they are; with the row on, a name leaves
// the gateway host for the resolver's own answer. The promise is core's, held for every resolver that lists a gateway (`test/web3/e2e-eth-gateway-redirect.test.ts` proves it on a fixture resolver); this spec reads it for the ENS package's own declaration.
// The fixture `site.eth` is a site published on the update rig, so nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-ens-gateway-redirect.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Frame, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, findChrome, findViewShowing, tabViews, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { openIntegrations, pressSwitch, rowWhoseNameIs } from '../../../../test/support/integrations-page-support.js'
import { launchPhase, startRig } from '../../../../test/web3/app-update-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 120_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The ENS row of the group of `.eth` names on the Name resolution page. */
const ENS_HEADING = 'Names ending .eth'
const ENS_ROW = "Orivon's ENS resolver"
/** The titles of the pages the verifier writes for a name it cannot load: no node to ask, no content, an answer it cannot check yet. */
const VERIFIER_PAGES = /^(Nothing here|Cannot check this site right now|Cannot verify this name yet)$/
const PAGE = '<!doctype html><meta charset="utf-8"><title>gateway fixture page</title><body>page</body>'
const INDEX = '<!doctype html><meta charset="utf-8"><title>gateway fixture index</title><body>index</body>'

/** Every tab's own URL, as the main process holds it. */
async function tabUrls (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((wc) => wc.getURL()))
}

/** Starts recording every redirect any page's main frame goes through, as the main process sees it. */
async function recordRedirects (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, webContents }) => {
    const seen: string[] = []
    ;(globalThis as { __gatewayRedirects?: string[] }).__gatewayRedirects = seen
    const watch = (wc: Electron.WebContents): void => {
      wc.on('did-redirect-navigation', (details) => { if (details.isMainFrame) seen.push(details.url) })
    }
    for (const wc of webContents.getAllWebContents()) watch(wc)
    electronApp.on('web-contents-created', (_event, wc) => { watch(wc) })
  })
}

async function redirectsSeen (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(() => (globalThis as { __gatewayRedirects?: string[] }).__gatewayRedirects ?? [])
}

async function toggleGatewaySetting (app: ElectronApplication, chrome: Page): Promise<void> {
  await chrome.evaluate(() => {
    (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3')
  })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const page = app.windows().find((w: Page) => w.url().startsWith('orivon://settings')) as Page
  await page.waitForSelector('#row-web3-eth-gateway')
  await page.locator('#row-web3-eth-gateway input[type=checkbox]').click()
}

/** Opens Name resolution and switches the row `name` of the group `heading` on or off as a person does, then waits until the page draws it so. The settings page stays open and in front: the caller brings its own tab back. */
async function switchRow (app: ElectronApplication, chrome: Page, heading: string, name: string, on: boolean): Promise<void> {
  const row = rowWhoseNameIs(await openIntegrations(app, chrome, '/type/name-resolution'), heading, name)
  await row.waitFor({ state: 'attached' })
  const input = row.locator('.switch input')
  if (await input.isChecked() !== on) await pressSwitch(input)
  expect(await waitFor(async () => await row.evaluate((element) => !element.classList.contains('off')) === on), `the row ${name} of ${heading} is drawn ${on ? 'on' : 'off'}`).toBe(true)
}

async function showTab (chrome: Page, id: string): Promise<void> {
  await chrome.click(`.tab[data-id="${id}"]`)
  expect(await waitFor(async () => (await activeTabInfo(chrome)).activeId === id)).toBe(true)
}

it('opens a .eth.limo address, a gateway of the ENS package, as the .eth name, and leaves everything else on the gateway', async () => {
  await runPhase('eth-gateway-redirect', async (check) => {
    const rig = await startRig({ site: { 'index.html': INDEX, 'page.html': PAGE } }, {})
    const server = createServer((request, response) => {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      if (request.url === '/go' || request.url === '/go-popup') {
        response.statusCode = 302
        response.setHeader('location', request.url === '/go' ? 'https://site.eth.limo/page.html?q=4#k' : 'https://site.eth.limo/page.html?q=5')
        response.end()
      } else if (request.url === '/popup') {
        response.end('<!doctype html><title>popup opener</title><button id="open" onclick="window.open(\'/go-popup\', \'\', \'width=400,height=400\')">open</button>')
      } else if (request.url === '/links') {
        response.end('<!doctype html><title>links</title><a id="same" href="https://site.eth.limo/page.html?q=2#kept">same</a> <a id="blank" target="_blank" href="https://site.eth.limo/page.html?q=3">blank</a>')
      } else {
        response.end('<!doctype html><title>frame host</title><iframe src="https://site.eth.limo/"></iframe>')
      }
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const loopback = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { 'site.eth': 'site' } })
      const running = app

      const chrome = findChrome(running)
      const firstTab = (await activeTabInfo(chrome)).activeId as string

      await recordRedirects(running)

      // 1. Typed: the bar shows the .eth name, the view is at its own origin, and the query and fragment survive.
      await clickAddressBarRetrying(chrome, 'site.eth.limo/page.html?q=1#f')
      const typed = await waitForTab(chrome, { address: 'ipfs://site.eth/page.html?q=1#f', title: 'gateway fixture page' })
      check(`a typed gateway address opens as the .eth name (${JSON.stringify(typed.info)})`, typed.ok)
      check('the view is at https://site.eth/', findViewShowing(running, chrome, 'https://site.eth/page.html?q=1#f') !== undefined)
      const typedRedirects = await redirectsSeen(running)
      check(`a typed gateway address is mapped before the load, so no request redirected (${JSON.stringify(typedRedirects)})`, !typedRedirects.some((url: string) => url.startsWith('https://site.eth/page.html?q=1')))

      // 2. A link in the same tab: an ordinary tab leaves it to the web-request redirect, which keeps the history entry.
      await clickAddressBarRetrying(chrome, `${loopback}/links`)
      expect((await waitForTab(chrome, { title: 'links' })).ok).toBe(true)
      const links = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/links`)
      if (links === undefined) throw new Error('the links page has no view')
      await links.click('#same').catch((error: unknown) => { if (!/closed/.test(String(error))) throw error })
      const same = await waitForTab(chrome, { address: 'ipfs://site.eth/page.html?q=2#kept', title: 'gateway fixture page' })
      check(`a same-tab gateway link opens the .eth name, keeping query and fragment (${JSON.stringify(same.info)})`, same.ok)

      // 3. A link that opens a new tab.
      await clickAddressBarRetrying(chrome, `${loopback}/links`)
      expect((await waitForTab(chrome, { title: 'links' })).ok).toBe(true)
      const before = await tabUrls(running)
      const linksAgain = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/links`)
      if (linksAgain === undefined) throw new Error('the links page has no view')
      await linksAgain.click('#blank')
      const blank = await waitForTab(chrome, { address: 'ipfs://site.eth/page.html?q=3', title: 'gateway fixture page' })
      check(`a _blank gateway link opens the .eth name in a new tab (${JSON.stringify(blank.info)}, from ${before.length} views)`, blank.ok)
      check('the new tab is not the first', (await activeTabInfo(chrome)).activeId !== firstTab)

      // 4. A server redirect to a gateway address, caught by the web-request path.
      await clickAddressBarRetrying(chrome, `${loopback}/go`)
      let redirectedAddress: string | undefined
      await waitFor(async () => {
        redirectedAddress = ((await activeTabInfo(chrome)) as { address?: string }).address
        return redirectedAddress?.startsWith('ipfs://site.eth/page.html?q=4') === true
      })
      check(`a server redirect to a gateway address ends at the .eth name, fragment kept (${String(redirectedAddress)})`, redirectedAddress === 'ipfs://site.eth/page.html?q=4#k')
      check('the web-request path is the one that moved it', (await redirectsSeen(running)).some((url: string) => url.startsWith('https://site.eth/page.html?q=4')))

      // 4b. A popup that keeps its opener and is redirected by the server to a gateway address.
      await clickAddressBarRetrying(chrome, `${loopback}/popup`)
      expect((await waitForTab(chrome, { title: 'popup opener' })).ok).toBe(true)
      const opener = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/popup`)
      if (opener === undefined) throw new Error('the popup opener has no view')
      await opener.click('#open').catch((error: unknown) => { if (!/closed/.test(String(error))) throw error })
      const popup = await waitForTab(chrome, { address: 'ipfs://site.eth/page.html?q=5', title: 'gateway fixture page' })
      check(`a popup that keeps its opener and is redirected to a gateway address opens the .eth name (${JSON.stringify(popup.info)})`, popup.ok)

      // 5. A gateway address in a page's own frame is untouched.
      await clickAddressBarRetrying(chrome, `${loopback}/frame`)
      expect((await waitForTab(chrome, { title: 'frame host' })).ok).toBe(true)
      await delay(ABSENCE_SETTLE_MS)
      const hostView = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/frame`)
      const frameUrls = hostView?.frames().map((frame: Frame) => frame.url()) ?? []
      check(`the page stays and no frame is at https://site.eth/ (${JSON.stringify(frameUrls)})`, hostView !== undefined && !frameUrls.some((url: string) => url.startsWith('https://site.eth/')))
      check('the tab address is the page, not the name', (await activeTabInfo(chrome)).address === `${loopback}/frame`)

      // 6. The gateway's own hosts keep their host; a name the ENS row answers for leaves it, and a name nothing can load keeps it.
      // 6a. With the row on, every .eth name is the resolver's to answer, so the address of a name it does not know leaves the gateway host.
      const kept: string[] = []
      for (const [typedAddress, host] of [['eth.limo', 'https://eth.limo/'], ['www.eth.limo', 'https://www.eth.limo/'], ['dns.eth.limo', 'https://dns.eth.limo/']] as const) {
        await clickAddressBarRetrying(chrome, typedAddress)
        const stayed = await waitFor(async () => (await tabUrls(running)).includes(host))
        const urls = await tabUrls(running)
        if (!stayed || urls.some((url) => url.startsWith('https://www.eth/') || url.startsWith('https://dns.eth/'))) kept.push(`${typedAddress} -> ${JSON.stringify(urls)}`)
      }
      check(`eth.limo, www.eth.limo and dns.eth.limo keep their host (${JSON.stringify(kept)})`, kept.length === 0)
      await clickAddressBarRetrying(chrome, 'other.eth.limo')
      const probeTab = (await activeTabInfo(chrome)).activeId as string
      const leaves = await waitFor(async () => (await tabUrls(running)).some((url) => url.startsWith('https://other.eth/')))
      // The page the name shows is the verifier's own: this run has no Ethereum node, so the ENS row answers that it cannot check the name.
      const answered = await waitFor(async () => VERIFIER_PAGES.test((await activeTabInfo(chrome)).title ?? ''), 60_000)
      const leftUrls = await tabUrls(running)
      const leftInfo = await activeTabInfo(chrome)
      check(`with the ENS row on the address of a name it does not know leaves the gateway host and shows the resolver's own answer (${JSON.stringify(leftInfo)}, ${JSON.stringify(leftUrls)})`, leaves && answered && !leftUrls.includes('https://other.eth.limo/') && (leftInfo.address ?? '') === 'other.eth')

      // 6b. With the row off nothing can load the name, so the address keeps its gateway host. The same tab is typed into, so no tab is left on the name.
      await switchRow(running, chrome, ENS_HEADING, ENS_ROW, false)
      await showTab(chrome, probeTab)
      await clickAddressBarRetrying(chrome, 'other.eth.limo')
      const stayedOff = await waitFor(async () => (await tabUrls(running)).includes('https://other.eth.limo/'))
      const offUrls = await tabUrls(running)
      check(`with the ENS row off the address of a name nothing can load keeps its host (${JSON.stringify(offUrls)})`, stayedOff && !offUrls.some((url) => url.startsWith('https://other.eth/')))
      await switchRow(running, chrome, ENS_HEADING, ENS_ROW, true)
      await showTab(chrome, firstTab)

      // 7. With the setting off a typed gateway address stays where it is.
      await showTab(chrome, firstTab)
      await toggleGatewaySetting(running, chrome)
      await showTab(chrome, firstTab)
      await clickAddressBarRetrying(chrome, 'site.eth.limo/')
      const stays = await waitFor(async () => (await tabUrls(running)).includes('https://site.eth.limo/'))
      const staysUrls = await tabUrls(running)
      check(`with the setting off the gateway address is loaded as typed (${JSON.stringify(staysUrls)})`, stays && !staysUrls.some((url) => url === 'https://site.eth/'))

      // 8. Setting it on again and reloading the tab goes through the web-request path alone.
      await toggleGatewaySetting(running, chrome)
      await showTab(chrome, firstTab)
      await chrome.click('#reload')
      const reloaded = await waitForTab(chrome, { address: 'ipfs://site.eth/', title: 'gateway fixture index' })
      check(`a reload of a tab holding a gateway address opens the .eth name (${JSON.stringify(reloaded.info)})`, reloaded.ok)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
    }
  })
}, TEST_TIMEOUT_MS)

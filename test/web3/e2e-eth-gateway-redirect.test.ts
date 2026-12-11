// An address under a gateway a name resolver lists opens as the name it stands for in the real shell: typed, followed as a link in
// the same tab or a new one, reached by a server redirect, and again through the web-request path when a tab holding a gateway address
// reloads after the setting is turned on. A gateway address inside a page's own frame, the gateway's own hosts, a name
// the verifier cannot load (the resolver's row switched off), and the setting off all stay as they are; with the row on, the name leaves the
// gateway host and the tab shows the resolver's own answer for a name it does not know. What else a page loads from a gateway address is
// e2e-eth-gateway-embedded.test.ts. The fixture resolver lists `names.gateway.test` for `.fixturens`, so `site.names.gateway.test` stands for
// `site.fixturens`, a page of the update rig; nothing leaves the machine.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Frame, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, findChrome, findViewShowing, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations, pressSwitch, rowWhoseNameIs } from '../support/integrations-page-support.js'
import { GATEWAY_HOST, NAMES_HEADING, RESOLVER_TITLE, gatewayAddressOf, nameOf, startGatewayRig } from './declared-gateway-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 120_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The title of the page the verifier shows for a name the resolver answers with no content. */
const NOTHING_HERE = 'Nothing here'
const NAME = nameOf('site')
/** The address of `NAME` under the gateway the resolver lists. */
const GATEWAY_ADDRESS = gatewayAddressOf('site')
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

/** Waits for the active tab to be the page `title` at `path` of the name: the address bar spells it with whatever scheme it writes for a name served from content, and ends it with the name and the path. */
async function waitForName (chrome: Page, path: string, title: string): Promise<{ ok: boolean, info: unknown }> {
  let info: Awaited<ReturnType<typeof activeTabInfo>> | undefined
  const ok = await waitFor(async () => {
    info = await activeTabInfo(chrome)
    return info.title === title && (info.address ?? '').endsWith(`://${NAME}${path}`)
  })
  return { ok, info }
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

it('opens an address under a gateway a resolver lists as the name, and leaves everything else on the gateway', async () => {
  await runPhase('eth-gateway-redirect', async (check) => {
    const gateways = await startGatewayRig({ site: { 'index.html': INDEX, 'page.html': PAGE } })
    const server = createServer((request, response) => {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      if (request.url === '/go' || request.url === '/go-popup') {
        response.statusCode = 302
        response.setHeader('location', request.url === '/go' ? `https://${GATEWAY_ADDRESS}/page.html?q=4#k` : `https://${GATEWAY_ADDRESS}/page.html?q=5`)
        response.end()
      } else if (request.url === '/popup') {
        response.end('<!doctype html><title>popup opener</title><button id="open" onclick="window.open(\'/go-popup\', \'\', \'width=400,height=400\')">open</button>')
      } else if (request.url === '/links') {
        response.end(`<!doctype html><title>links</title><a id="same" href="https://${GATEWAY_ADDRESS}/page.html?q=2#kept">same</a> <a id="blank" target="_blank" href="https://${GATEWAY_ADDRESS}/page.html?q=3">blank</a>`)
      } else {
        response.end(`<!doctype html><title>frame host</title><iframe src="https://${GATEWAY_ADDRESS}/"></iframe>`)
      }
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const loopback = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
    let app: ElectronApplication | undefined
    try {
      const started = await gateways.start()
      app = started.app
      const running = app
      check(`the resolver is added (${started.installed})`, started.installed === 'installed')
      if (started.installed !== 'installed') throw new Error('the resolver that lists the gateway was not added')

      const chrome = findChrome(running)
      const firstTab = (await activeTabInfo(chrome)).activeId as string

      await recordRedirects(running)

      // 1. Typed: the bar shows the name, the view is at its own origin, and the query and fragment survive.
      await clickAddressBarRetrying(chrome, `${GATEWAY_ADDRESS}/page.html?q=1#f`)
      const typed = await waitForName(chrome, '/page.html?q=1#f', 'gateway fixture page')
      check(`a typed gateway address opens as the name (${JSON.stringify(typed.info)})`, typed.ok)
      check(`the view is at https://${NAME}/`, findViewShowing(running, chrome, `https://${NAME}/page.html?q=1#f`) !== undefined)
      const typedRedirects = await redirectsSeen(running)
      check(`a typed gateway address is mapped before the load, so no request redirected (${JSON.stringify(typedRedirects)})`, !typedRedirects.some((url: string) => url.startsWith(`https://${NAME}/page.html?q=1`)))

      // 2. A link in the same tab: an ordinary tab leaves it to the web-request redirect, which keeps the history entry.
      await clickAddressBarRetrying(chrome, `${loopback}/links`)
      expect((await waitForTab(chrome, { title: 'links' })).ok).toBe(true)
      const links = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/links`)
      if (links === undefined) throw new Error('the links page has no view')
      await links.click('#same').catch((error: unknown) => { if (!/closed/.test(String(error))) throw error })
      const same = await waitForName(chrome, '/page.html?q=2#kept', 'gateway fixture page')
      check(`a same-tab gateway link opens the name, keeping query and fragment (${JSON.stringify(same.info)})`, same.ok)

      // 3. A link that opens a new tab.
      await clickAddressBarRetrying(chrome, `${loopback}/links`)
      expect((await waitForTab(chrome, { title: 'links' })).ok).toBe(true)
      const before = await tabUrls(running)
      const linksAgain = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/links`)
      if (linksAgain === undefined) throw new Error('the links page has no view')
      await linksAgain.click('#blank')
      const blank = await waitForName(chrome, '/page.html?q=3', 'gateway fixture page')
      check(`a _blank gateway link opens the name in a new tab (${JSON.stringify(blank.info)}, from ${before.length} views)`, blank.ok)
      check('the new tab is not the first', (await activeTabInfo(chrome)).activeId !== firstTab)

      // 4. A server redirect to a gateway address, caught by the web-request path.
      await clickAddressBarRetrying(chrome, `${loopback}/go`)
      let redirectedAddress: string | undefined
      await waitFor(async () => {
        redirectedAddress = ((await activeTabInfo(chrome)) as { address?: string }).address
        return redirectedAddress?.includes(`://${NAME}/page.html?q=4`) === true
      })
      check(`a server redirect to a gateway address ends at the name, fragment kept (${String(redirectedAddress)})`, redirectedAddress?.endsWith(`://${NAME}/page.html?q=4#k`) === true)
      check('the web-request path is the one that moved it', (await redirectsSeen(running)).some((url: string) => url.startsWith(`https://${NAME}/page.html?q=4`)))

      // 4b. A popup that keeps its opener and is redirected by the server to a gateway address.
      await clickAddressBarRetrying(chrome, `${loopback}/popup`)
      expect((await waitForTab(chrome, { title: 'popup opener' })).ok).toBe(true)
      const opener = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/popup`)
      if (opener === undefined) throw new Error('the popup opener has no view')
      await opener.click('#open').catch((error: unknown) => { if (!/closed/.test(String(error))) throw error })
      const popup = await waitForName(chrome, '/page.html?q=5', 'gateway fixture page')
      check(`a popup that keeps its opener and is redirected to a gateway address opens the name (${JSON.stringify(popup.info)})`, popup.ok)

      // 5. A gateway address in a page's own frame is untouched.
      await clickAddressBarRetrying(chrome, `${loopback}/frame`)
      expect((await waitForTab(chrome, { title: 'frame host' })).ok).toBe(true)
      await delay(ABSENCE_SETTLE_MS)
      const hostView = tabViews(running, chrome).find((w: Page) => w.url() === `${loopback}/frame`)
      const frameUrls = hostView?.frames().map((frame: Frame) => frame.url()) ?? []
      check(`the page stays and no frame is at https://${NAME}/ (${JSON.stringify(frameUrls)})`, hostView !== undefined && !frameUrls.some((url: string) => url.startsWith(`https://${NAME}/`)))
      check('the tab address is the page, not the name', (await activeTabInfo(chrome)).address === `${loopback}/frame`)

      // 6. The gateway's own hosts keep their host; a name the resolver is asked for leaves it, and a name nothing can load keeps it.
      // 6a. With the resolver's row on, every name under its namespace is the resolver's to answer, so an address of a name it does not know leaves the gateway host and the tab shows the resolver's own "not found".
      const kept: string[] = []
      for (const typedAddress of [GATEWAY_HOST, ...['www', 'dns'].map((label) => gatewayAddressOf(label))]) {
        await clickAddressBarRetrying(chrome, `https://${typedAddress}/`)
        const stayed = await waitFor(async () => (await tabUrls(running)).includes(`https://${typedAddress}/`))
        const urls = await tabUrls(running)
        if (!stayed || urls.some((url) => ['www', 'dns'].some((label) => url.startsWith(`https://${nameOf(label)}/`)))) kept.push(`${typedAddress} -> ${JSON.stringify(urls)}`)
      }
      check(`the gateway's own host, www and dns keep their host (${JSON.stringify(kept)})`, kept.length === 0)
      await clickAddressBarRetrying(chrome, `https://${gatewayAddressOf('other')}/`)
      const probeTab = (await activeTabInfo(chrome)).activeId as string
      let unknownInfo: Awaited<ReturnType<typeof activeTabInfo>> | undefined
      const unknown = await waitFor(async () => {
        unknownInfo = await activeTabInfo(chrome)
        return unknownInfo.title === NOTHING_HERE && (unknownInfo.address ?? '').includes(nameOf('other'))
      })
      const unknownUrls = await tabUrls(running)
      check(`with the resolver's row on the address of a name it does not know leaves the gateway host and shows the resolver's own answer (${JSON.stringify(unknownInfo)}, ${JSON.stringify(unknownUrls)})`, unknown && unknownUrls.includes(`https://${nameOf('other')}/`) && !unknownUrls.includes(`https://${gatewayAddressOf('other')}/`))

      // 6b. With the row off nothing can load the name, so the address keeps its gateway host. The same tab is typed into, so no tab is left on the name.
      await switchRow(running, chrome, NAMES_HEADING, RESOLVER_TITLE, false)
      await showTab(chrome, probeTab)
      await clickAddressBarRetrying(chrome, `https://${gatewayAddressOf('other')}/`)
      const stayedOff = await waitFor(async () => (await tabUrls(running)).includes(`https://${gatewayAddressOf('other')}/`))
      const offUrls = await tabUrls(running)
      check(`with the resolver's row off the address of a name nothing can load keeps its host (${JSON.stringify(offUrls)})`, stayedOff && !offUrls.some((url) => url.startsWith(`https://${nameOf('other')}/`)))
      await switchRow(running, chrome, NAMES_HEADING, RESOLVER_TITLE, true)
      await showTab(chrome, firstTab)

      // 7. With the setting off a typed gateway address stays where it is.
      await showTab(chrome, firstTab)
      await toggleGatewaySetting(running, chrome)
      await showTab(chrome, firstTab)
      await clickAddressBarRetrying(chrome, `https://${GATEWAY_ADDRESS}/`)
      const stays = await waitFor(async () => (await tabUrls(running)).includes(`https://${GATEWAY_ADDRESS}/`))
      const staysUrls = await tabUrls(running)
      check(`with the setting off the gateway address is loaded as typed (${JSON.stringify(staysUrls)})`, stays && !staysUrls.some((url) => url === `https://${NAME}/`))

      // 8. Setting it on again and reloading the tab goes through the web-request path alone.
      await toggleGatewaySetting(running, chrome)
      await showTab(chrome, firstTab)
      await chrome.click('#reload')
      const reloaded = await waitForName(chrome, '/', 'gateway fixture index')
      check(`a reload of a tab holding a gateway address opens the name (${JSON.stringify(reloaded.info)})`, reloaded.ok)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateways.rig.close()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
    }
  })
}, TEST_TIMEOUT_MS)

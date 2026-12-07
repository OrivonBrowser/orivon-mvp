// An IPNS key a name points to goes to a name service only while the lookup-service switch on the IPFS package's page is on. A fixture that holds the sites' blocks and no IPNS record stands in for the node (the
// test seam), and a second fixture is every gateway and name service the reader may reach and holds the records: with the switch on (as it starts) the record is found through the name service and the
// site loads; with the switch off the key reaches nothing but the node, the tab offers the public gateways in place of the site, and not one request reaches the service; with it on again the next
// load asks it again, in the same run, so the page reads the switch at each load.
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { everyDeclaredNameEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { openPackagePage } from '../support/package-gui-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 14 + APP_CLOSE_RACE_MS + 180_000
const SITES = {
  first: { 'index.html': '<!doctype html><meta charset="utf-8"><title>name service first</title><h1>first</h1>' },
  second: { 'index.html': '<!doctype html><meta charset="utf-8"><title>name service second</title><h1>second</h1>' },
  third: { 'index.html': '<!doctype html><meta charset="utf-8"><title>name service third</title><h1>third</h1>' }
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Bridge = { orivonInternal: { request: (domain: string, command: unknown) => Promise<{ view?: { lookupService?: boolean } }> } }

/** Presses the lookup-service switch on the package's page to `on`, and waits until the browser holds that value. */
async function setSwitch (running: Parameters<typeof openPackagePage>[0], chrome: Page, on: boolean): Promise<void> {
  const page = await openPackagePage(running, chrome, 'orivon.ipfs')
  const control = page.locator('#node-lookup-switch')
  await control.waitFor({ state: 'attached', timeout: 30_000 })
  if ((await control.isChecked()) !== on) await control.evaluate((input) => { (input as HTMLInputElement).click() })
  const held = async (): Promise<boolean | undefined> => (await page.evaluate(async () => await (window as unknown as Bridge).orivonInternal.request('nodeSettings', { type: 'view' }))).view?.lookupService
  expect(await waitFor(async () => await held() === on, 20_000)).toBe(true)
}

it('[ipfs-name-service-switch] asks the name service for an IPNS record only while the lookup-service switch is on, read at each load', async () => {
  await runPhase('ipfs-name-service-switch', async (check) => {
    const node = await startNamedGateway(SITES)
    const service = await startNamedGateway(SITES, { ipnsKeys: ['first', 'second', 'third'] })
    const asked = (key: string): number => service.calls.filter((call) => call.path === `/name/${key}`).length
    const [first, second, third] = [service.keys['first']!, service.keys['second']!, service.keys['third']!]
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'first.eth': `ipns://${first}`, 'second.eth': `ipns://${second}`, 'third.eth': `ipns://${third}` }),
          ...everyDeclaredNameEnv(service),
          ORIVON_TEST_DOH: `${service.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url
        }
      })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      // The switch is on as the browser starts: the node has no record, the name service has it, and the site loads.
      await clickAddressBarRetrying(chrome, 'ipfs://first.eth/')
      const loaded = await waitForTab(chrome, { address: 'ipfs://first.eth/', title: 'name service first' }, 60_000)
      check(`with the switch on the site loads from the record the name service gave (${JSON.stringify(loaded.info)})`, loaded.ok)
      check(`the name service was asked for the key (${String(asked(first))} times)`, asked(first) > 0)
      expect(loaded.ok).toBe(true)

      // The switch is turned off on the package's page: the next load asks the node alone, which has no record, so the tab offers the public gateways and nothing reaches the service.
      await setSwitch(running, chrome, false)
      const before = service.requests.length
      await clickAddressBarRetrying(chrome, 'ipfs://second.eth/')
      let text = ''
      await waitFor(async () => {
        const view = findViewShowing(running, chrome, 'https://second.eth/')
        if (view === undefined) return false
        text = await evaluateRetrying(view, () => document.body.innerText).catch(() => '')
        return text.includes('Load through public gateways')
      }, 90_000)
      check(`with the switch off the tab offers the public gateways in place of the site (${text.replaceAll('\n', ' | ').slice(0, 160)})`, text.includes('Load through public gateways'))
      check(`the name service was never asked for the key (${JSON.stringify(service.calls.filter((call) => call.path.includes(second)))})`, asked(second) === 0)
      check(`nothing at all reached the service while the switch was off (${String(service.requests.length - before)} requests)`, service.requests.length === before)
      expect(service.requests.length).toBe(before)

      // On again, in the same run: the next load asks the service.
      await setSwitch(running, chrome, true)
      await clickAddressBarRetrying(chrome, 'ipfs://third.eth/')
      const again = await waitForTab(chrome, { address: 'ipfs://third.eth/', title: 'name service third' }, 60_000)
      check(`with the switch on again the site loads (${JSON.stringify(again.info)})`, again.ok)
      check(`and the name service was asked for the key (${String(asked(third))} times)`, asked(third) > 0)
      expect(again.ok).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      await service.close()
    }
  })
}, TEST_TIMEOUT_MS)

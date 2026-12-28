// An ipfs:// page is never read from a public gateway on the browser's own: when the node Orivon runs cannot give it, the
// tab shows a page that says so, with a "Load through public gateways" button, and not one request goes to a gateway until
// the button is pressed. The press loads this site, and only this site, through the gateways; another site is refused again.
// A fixture that cannot give the sites' roots stands in for the node (the test seam), and a second fixture for the public gateways: every gateway and name service the reader may
// reach is that one fixture, so a request to any of them is in its log.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { LOAD_ORDER_PLACE } from '../../../protocols/resolution/load-order.js'
import { everyDeclaredNameEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { shoot } from '../../../../test/support/auth-support.js'
import type { Page } from 'playwright'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS } from '../integration/tests/ipfs-rows.test-helpers.js'
import { GATEWAYS_ROW, IPFS_DECLARATION } from '../integration/declaration.js'

const RETRY_WAIT_MS = 1_000
// The gateways row's words are the package's own: the page quotes them after the integration that brought the row, and says nothing about the row beyond them.
const GATEWAYS_WORDS = IPFS_DECLARATION.loadRows?.find((row) => row.id === GATEWAYS_ROW)
const OFFER_LEAD = new RegExp(`${IPFS_DECLARATION.name}(?: from [^,]+)?, can load this site instead, so Orivon asks first\\. Nothing has been asked of it yet\\.`)
const OFFER_HINT = new RegExp(`To load this way every time, set the row of ${IPFS_DECLARATION.name}(?: from [^ ]+)? to On in ${LOAD_ORDER_PLACE.words}\\.`)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 10 + APP_CLOSE_RACE_MS + 120_000
const SITES = {
  one: { 'index.html': '<!doctype html><meta charset="utf-8"><title>consent one</title><h1>one</h1>' },
  two: { 'index.html': '<!doctype html><meta charset="utf-8"><title>consent two</title><h1>two</h1>' }
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[ipfs-gateway-consent] refuses to read a gateway until the person presses the button, then loads that site through them and no other', async () => {
  await runPhase('ipfs-gateway-consent', async (check) => {
    // The node: a fixture that holds both sites and answers 503, as the real node does for a lookup it remembers as empty, for their roots.
    const node = await startNamedGateway(SITES)
    node.failRoot('one', 503, 100_000)
    node.failRoot('two', 503, 100_000)
    const nodeUrl = node.url
    const publicGateway = await startNamedGateway(SITES)
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
          ...everyDeclaredNameEnv(publicGateway),
          ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: nodeUrl,
          ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: String(RETRY_WAIT_MS)
        }
      })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      const rootOne = publicGateway.roots['one']!
      const rootTwo = publicGateway.roots['two']!
      const shown = async (root: string): Promise<string> => {
        let text = ''
        await waitFor(async () => {
          const view = findViewShowing(running, chrome, `https://${root}.ipfs.orivon/`)
          if (view === undefined) return false
          text = await evaluateRetrying(view, () => document.body.innerText).catch(() => '')
          return text.includes('Load through public gateways')
        }, 90_000)
        if (!text.includes('Load through public gateways')) throw new Error(`the offer never appeared: windows ${JSON.stringify(running.windows().map((page) => page.url()))}, tab ${JSON.stringify(await activeTabInfo(chrome))}`)
        return text
      }

      await clickAddressBarRetrying(chrome, `ipfs://${rootOne}`)
      const refused = await shown(rootOne)
      check(`the page offers the gateways in the package's own words, says nothing has been asked of them yet, and points to Integrations, under Loading (${refused.replaceAll('\n', ' | ')})`, GATEWAYS_WORDS?.note !== undefined && GATEWAYS_WORDS.offer !== undefined && OFFER_LEAD.test(refused) && refused.includes(GATEWAYS_WORDS.note) && refused.includes(GATEWAYS_WORDS.offer) && OFFER_HINT.test(refused))
      check(`no gateway was asked before the press (${JSON.stringify(publicGateway.requests)})`, publicGateway.requests.length === 0)
      expect(publicGateway.requests).toEqual([])

      const view = findViewShowing(running, chrome, `https://${rootOne}.ipfs.orivon/`)
      if (view === undefined) throw new Error('no view shows the refused site')
      await shoot(running, chrome, view, 'ipfs-gateway-offer')
      check(`and still none when the person is about to press (${JSON.stringify(publicGateway.requests)})`, publicGateway.requests.length === 0)
      expect(publicGateway.requests).toEqual([])
      // A real press: the browser marks a navigation the person started, and the host follows no other.
      await view.locator(`[id="load-through-${IPFS_GATEWAYS}"]`).click()
      const loaded = await waitForTab(chrome, { title: 'consent one' }, 60_000)
      check(`the site loaded through the gateways (${JSON.stringify(loaded.info)})`, loaded.ok)
      check('the gateways were asked', publicGateway.requests.length > 0)
      expect(loaded.ok).toBe(true)

      // The yes is for this site: another site is refused again, and nothing more reaches a gateway for it.
      const before = publicGateway.requests.length
      await clickAddressBarRetrying(chrome, `ipfs://${rootTwo}`)
      const second = await shown(rootTwo)
      check('another site is refused again', second.includes('Load through public gateways'))
      check('and no gateway was asked for it', publicGateway.requests.length === before)
      expect(publicGateway.requests.length).toBe(before)

      // The switch for the nodes is in Settings under Tunnels, off by default, in the words the person reads.
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/tunnels') })
      let settings: Page | undefined
      await waitFor(() => { settings = running.windows().find((w) => w.url().startsWith('orivon://settings')); return settings !== undefined })
      if (settings === undefined) throw new Error('Settings did not open')
      const row = settings.locator('#row-route-nodes')
      await row.waitFor()
      const label = (await row.textContent()) ?? ''
      check(`the switch says what it does (${label.slice(0, 120)})`, label.includes('Use tunnel to run network nodes (such as IPFS and Swarm)') && label.includes('connect directly'))
      check('it is off by default', !(await row.locator('input[type=checkbox]').isChecked()))
      await shoot(running, chrome, settings, 'settings-tunnels-nodes')
      expect(await row.locator('input[type=checkbox]').isChecked()).toBe(false)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await publicGateway.close()
      await node.close()
    }
  })
}, TEST_TIMEOUT_MS)

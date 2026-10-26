// A .eth name with several records loads from the first of them, in the person's order, that serves it, and is always at
// https://<name>.eth, so its storage and grants follow the name: records.eth carries an owner contenthash on IPFS, a Swarm
// record and an IPFS record, and the order decides which one loads.
//   - the owner's IPFS site wrote local storage; when the node cannot give it any more, Swarm loads at the same origin and reads it;
//   - with the owner row Off, the IPFS record (another site) loads instead;
//   - the address bar and the site info say which network the page came from, and the row, in the table's words;
//   - with the Swarm node row set to Ask, the error page offers it once, and the next load asks again.
// A fixture that cannot give the owner site's root stands in for the IPFS node (the test seam), a second for the public gateways,
// which nothing here may ask.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, LOAD_ORDER_PLACE, ROW_WORDS, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { assertNoElectronSurvivors, launchElectron, profileDirOf, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { startSwarmFixture } from '../apps/swarm-gateway/gateway.mjs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const RETRY_WAIT_MS = 1_000
const LOAD_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 4 + 4 * LOAD_TIMEOUT_MS

const page = (title: string, script = ''): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}${script}</body>`
const IPFS_SITES = {
  owner: {
    'index.html': page('records ipfs', '<script src="app.js"></script>'),
    'app.js': 'localStorage.setItem("seen", "from-ipfs"); document.title = "records ipfs: stored"'
  },
  record: { 'index.html': page('records ipfs record') }
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The Web3 Score page's text, where the site info says which row loaded the page and which were tried first. */
async function siteInfoText (app: ElectronApplication, chrome: Page): Promise<string> {
  const popupOf = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => popupOf() !== undefined, 5_000)) throw new Error('the site info did not open')
  const popup = popupOf()!
  await waitFor(async () => (await popup.evaluate(() => document.body.innerText)).includes('Loaded from'), 8_000)
  const text = await popup.evaluate(() => document.body.innerText)
  await chrome.click('#web3-score-btn')
  await waitFor(() => popupOf() === undefined, 5_000)
  await chrome.waitForTimeout(400)
  return text
}

it('[app:eth-name-loads-from-its-records-in-order] [app:eth-name-shown-by-network] loads a .eth name from the first of its records in the person\'s order, always at the name\'s own origin, and asks once for a source set to Ask', async () => {
  await runPhase('eth-records-order', async (check) => {
    const node = await startFixtureGateway(IPFS_SITES)
    const publicGateway = await startFixtureGateway(IPFS_SITES)
    const swarm = await startSwarmFixture()
    const swarmSite = swarm.addSite({ 'index.html': page('records swarm', '<script src="app.js"></script>'), 'app.js': 'document.title = "records swarm: " + (localStorage.getItem("seen") ?? "nothing")' })
    const ownerCid = node.roots['owner']!
    const recordCid = node.roots['record']!
    const names = (extra: Record<string, string> = {}): string => JSON.stringify({ 'records.eth': { contenthash: `ipfs://${ownerCid}`, 'content.bzz': `bzz://${swarmSite}`, ...extra } })
    const launch = async (fixtures: string, order?: string, reuseProfile?: string): Promise<{ app: ElectronApplication, chrome: Page }> => {
      const app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(reuseProfile === undefined ? {} : { reuseProfile }),
        ...(order === undefined ? {} : { seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) } }),
        env: {
          ORIVON_TEST_ETH_FIXTURES: fixtures,
          ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
          ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url,
          ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: String(RETRY_WAIT_MS),
          ORIVON_TEST_SWARM_ENDPOINTS: swarm.url
        }
      })
      await waitFor(() => app.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      return { app, chrome }
    }
    const open = async (chrome: Page, title: string): Promise<{ ok: boolean, info: Awaited<ReturnType<typeof activeTabInfo>> }> => {
      await clickAddressBarRetrying(chrome, 'records.eth')
      return await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)
    }
    let running: ElectronApplication | undefined
    try {
      // The owner's record on IPFS loads first, and its script writes local storage under https://records.eth.
      let started = await launch(names())
      running = started.app
      const first = await open(started.chrome, 'records ipfs: stored')
      check(`the owner's IPFS site loads, shown as ipfs://records.eth/ (${JSON.stringify(first.info)})`, first.ok && first.info.address === 'ipfs://records.eth/')
      const kept = profileDirOf(running)
      await closeElectronApp(running, undefined, { keepProfile: true })
      running = undefined

      // The node can no longer give the owner's site: Swarm loads at the same origin and reads what the IPFS load stored.
      node.failRoot('owner', 503, 100_000)
      started = await launch(names(), undefined, kept)
      running = started.app
      const swarmLoad = await open(started.chrome, 'records swarm: from-ipfs')
      check(`the Swarm record loads when the IPFS node cannot, shown as bzz://records.eth/, and reads the storage written under the earlier load (${JSON.stringify(swarmLoad.info)})`, swarmLoad.ok && swarmLoad.info.address === 'bzz://records.eth/')
      const view = findViewShowing(running, started.chrome, 'https://records.eth/')
      check('the page runs at https://records.eth in both loads', view !== undefined && await evaluateRetrying(view, () => location.origin) === 'https://records.eth')
      const info = await siteInfoText(running, started.chrome)
      check(`the site info names the Swarm node as the source and the IPFS node as tried first (${info.slice(0, 300).replaceAll('\n', ' | ')})`, info.includes('Loaded from') && info.includes(ROW_WORDS['swarm-node'].name) && info.includes('Tried first') && info.includes(ROW_WORDS['ipfs-node'].name))
      check('no public gateway was asked', publicGateway.requests.length === 0, JSON.stringify(publicGateway.requests))
      await closeElectronApp(running)
      running = undefined

      // With the owner row Off the owner's contenthash is skipped, and the IPFS record loads: another site, still at the name's origin.
      started = await launch(names({ 'content.ipfs': `ipfs://${recordCid}` }), encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'owner', 'off')))
      running = started.app
      const ipfsRecord = await open(started.chrome, 'records ipfs record')
      check(`with the owner row Off the IPFS record loads, shown as ipfs://records.eth/ (${JSON.stringify(ipfsRecord.info)})`, ipfsRecord.ok && ipfsRecord.info.address === 'ipfs://records.eth/')
      const recordView = findViewShowing(running, started.chrome, 'https://records.eth/')
      check('and runs at https://records.eth', recordView !== undefined)
      const recordInfo = await siteInfoText(running, started.chrome)
      check(`the site info names the IPFS node and the record it read (${recordInfo.slice(0, 300).replaceAll('\n', ' | ')})`, recordInfo.includes(ROW_WORDS['ipfs-node'].name) && recordInfo.includes('content.ipfs'))
      await closeElectronApp(running)
      running = undefined

      // With the Swarm node row set to Ask the walk stops there: the page offers it once, and the press loads from it for that load only.
      started = await launch(names(), encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'swarm-node', 'ask')))
      running = started.app
      const asked = await open(started.chrome, 'Cannot check this site right now')
      check(`the error page appears (${JSON.stringify(asked.info)})`, asked.ok)
      const errorView = findViewShowing(running, started.chrome, 'https://records.eth/')
      if (errorView === undefined) throw new Error('no view shows the error page')
      const button = errorView.locator('#load-through-swarm-node')
      const offered = await button.textContent({ timeout: 10_000 }).catch(() => null)
      check(`it offers "${ROW_WORDS['swarm-node'].offer}" (${String(offered)})`, offered === ROW_WORDS['swarm-node'].offer)
      const text = await evaluateRetrying(errorView, () => document.body.innerText)
      check('it points to the Settings table in its words', text.includes(LOAD_ORDER_PLACE.words))
      check(`nothing was asked of the Swarm node before the press (${String(swarm.requests.length)})`, swarm.requests.length === 0)
      await button.click()
      const pressed = await waitForTab(started.chrome, { title: 'records swarm: nothing' }, LOAD_TIMEOUT_MS)
      check(`the press loads from the Swarm node (${JSON.stringify(pressed.info)})`, pressed.ok && swarm.requests.length > 0)
      const again = await open(started.chrome, 'Cannot check this site right now')
      check('the next load asks again', again.ok)
      check('no public gateway was asked', publicGateway.requests.length === 0, JSON.stringify(publicGateway.requests))

      expect(first.ok && swarmLoad.ok && ipfsRecord.ok && asked.ok && pressed.ok && again.ok).toBe(true)
      expect(offered).toBe(ROW_WORDS['swarm-node'].offer)
    } finally {
      if (running !== undefined) await closeElectronApp(running)
      await node.close()
      await publicGateway.close()
      await swarm.close()
    }
  })
}, TEST_TIMEOUT_MS)

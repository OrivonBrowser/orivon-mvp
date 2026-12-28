// A .eth name with several records loads from the first of them, in the person's order, that serves it, and is always at
// https://<name>.eth, so its storage and grants follow the name: records.eth carries an owner contenthash on IPFS, a Swarm
// record and an IPFS record, and the order decides which one loads.
//   - the owner's IPFS site wrote local storage; with the owner row turned Off in Integrations, Swarm loads at the same origin and reads it,
//     and the address bar and the site info say Swarm and the row;
//   - with the owner row Off, the IPFS record (another site) loads instead, shown as IPFS;
//   - with the Swarm node row set to Ask, for a name whose only record is on Swarm, the error page offers it once, the press loads from it for that load only, and the next load asks again.
// Fixtures stand in for the IPFS node (a test build keeps that row On whatever the order says), the public gateways, which nothing here may ask, and the Swarm node.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, LOAD_ORDER_PLACE, ROW_WORDS, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { FRESH_LOAD_ORDER, savedLoadOrder, setLoadRowMode, SWARM_ROW, SWARM_WORDS } from '../support/load-order-support.js'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IPFS_WORDS } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const ROWS = '.load-order .lo-row'
const RETRY_WAIT_MS = 1_000
const LOAD_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 4 + 4 * LOAD_TIMEOUT_MS

const savedOrder = async (app: ElectronApplication): Promise<string> => await savedLoadOrder(app) ?? ''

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
  await runPhase('eth-records-order', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[records-order] ${pass ? 'ok  ' : 'FAIL'} ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const node = await startNamedGateway(IPFS_SITES)
    const publicGateway = await startNamedGateway(IPFS_SITES)
    const swarm = await startSwarmNode()
    const swarmListing = await listSwarmNode()
    const swarmSite = swarm.addSite({ 'index.html': page('records swarm', '<script src="app.js"></script>'), 'app.js': 'document.title = "records swarm: " + (localStorage.getItem("seen") ?? "nothing")' })
    const ownerCid = node.roots['owner']!
    const recordCid = node.roots['record']!
    const names = (extra: Record<string, string> = {}): string => JSON.stringify({
      'records.eth': { contenthash: `ipfs://${ownerCid}`, 'content.bzz': `bzz://${swarmSite}`, ...extra },
      'ask.eth': { 'content.bzz': `bzz://${swarmSite}` }
    })
    const launch = async (fixtures: string, order?: string): Promise<{ app: ElectronApplication, chrome: Page }> => {
      const app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(order === undefined ? {} : { seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) } }),
        env: {
          ORIVON_TEST_ETH_FIXTURES: fixtures,
          ...ipfsGatewayEnv(publicGateway),
          ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url,
          ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: String(RETRY_WAIT_MS),
          ...swarmListing.env
        }
      })
      await waitFor(async () => await shellWindowCount(app) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      return { app, chrome }
    }
    const open = async (chrome: Page, title: string, name = 'records.eth'): Promise<{ ok: boolean, info: Awaited<ReturnType<typeof activeTabInfo>> }> => {
      await clickAddressBarRetrying(chrome, name)
      return await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)
    }
    let running: ElectronApplication | undefined
    try {
      // The owner's record on IPFS loads first, and its script writes local storage under https://records.eth.
      let started = await launch(names())
      running = started.app
      const first = await open(started.chrome, 'records ipfs: stored')
      check(`the owner's IPFS site loads, shown as ipfs://records.eth/ (${JSON.stringify(first.info)})`, first.ok && first.info.address === 'ipfs://records.eth/')
      // The person turns the Site Owner Default row Off in Integrations, under Loading: the next load of the name takes its next record, at the same origin.
      const settings = await openIntegrations(running, started.chrome, '/loading')
      await settings.waitForSelector(ROWS)
      await setLoadRowMode(settings, 'owner', 'off')
      const saved = await waitFor(async () => (await savedOrder(started.app)).includes('owner:off'), 10_000)
      check(`the order is saved with the owner row Off (${await savedOrder(started.app)})`, saved)
      const swarmLoad = await open(started.chrome, 'records swarm: from-ipfs')
      check(`the Swarm record loads once the owner row is Off, shown as bzz://records.eth/, and reads the storage the IPFS load wrote (${JSON.stringify(swarmLoad.info)}; node asked ${String(node.requests.length)} times, Swarm ${String(swarm.requests.length)})`, swarmLoad.ok && swarmLoad.info.address === 'bzz://records.eth/')
      const view = findViewShowing(running, started.chrome, 'https://records.eth/')
      check('the page runs at https://records.eth in both loads', view !== undefined && await evaluateRetrying(view, () => location.origin) === 'https://records.eth')
      const info = await siteInfoText(running, started.chrome)
      check(`the site info names the Swarm node as the source, by its row's name (${info.slice(0, 300).replaceAll('\n', ' | ')})`, info.includes('Loaded from') && info.includes(SWARM_WORDS.name))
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
      check(`the site info names the IPFS node and the record it read (${recordInfo.slice(0, 300).replaceAll('\n', ' | ')})`, recordInfo.includes(IPFS_WORDS.node.name) && recordInfo.includes('content.ipfs'))
      await closeElectronApp(running)
      running = undefined

      // With the Swarm node row set to Ask, a name whose only record is on Swarm stops the walk at that row: the page offers it once, and the press loads from it for that load only.
      started = await launch(names(), encodeLoadOrder(setMode(FRESH_LOAD_ORDER, SWARM_ROW, 'ask')))
      running = started.app
      const swarmBefore = swarm.requests.length
      const asked = await open(started.chrome, 'Cannot check this site right now', 'ask.eth')
      check(`the error page appears (${JSON.stringify(asked.info)})`, asked.ok)
      const errorView = findViewShowing(running, started.chrome, 'https://ask.eth/')
      if (errorView === undefined) throw new Error('no view shows the error page')
      const button = errorView.locator(`[id="load-through-${SWARM_ROW}"]`)
      const offered = await button.textContent({ timeout: 10_000 }).catch(() => null)
      const text = await evaluateRetrying(errorView, () => document.body.innerText)
      // A row an installed integration brought, a package of the build among them, is worded by the integration and quoted: the button is the browser's own, and the page says what the integration offers.
      check(`it offers the integration's words, quoted: "${SWARM_WORDS.offer}" (${String(offered)}; the page says ${text.slice(0, 400).replaceAll('\n', ' | ')})`, offered === 'Load it once' && text.includes(`It offers: ${SWARM_WORDS.offer}`))
      check('it points to the table in its words', text.includes(LOAD_ORDER_PLACE.words))
      check(`nothing was asked of the Swarm node before the press (${String(swarm.requests.length - swarmBefore)})`, swarm.requests.length === swarmBefore)
      await button.click({ timeout: 5_000 }).catch(() => {})
      const pressed = await waitForTab(started.chrome, { title: 'records swarm: nothing' }, LOAD_TIMEOUT_MS)
      check(`the press loads from the Swarm node (${JSON.stringify(pressed.info)})`, pressed.ok && swarm.requests.length > swarmBefore)
      const again = await open(started.chrome, 'Cannot check this site right now', 'ask.eth')
      check('the next load asks again', again.ok)
      check('no public gateway was asked', publicGateway.requests.length === 0, JSON.stringify(publicGateway.requests))

      expect(first.ok && swarmLoad.ok && ipfsRecord.ok && asked.ok && pressed.ok && again.ok).toBe(true)
      expect(offered).toBe('Load it once')
    } finally {
      if (running !== undefined) await closeElectronApp(running)
      await node.close()
      await publicGateway.close()
      await swarm.close()
      swarmListing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

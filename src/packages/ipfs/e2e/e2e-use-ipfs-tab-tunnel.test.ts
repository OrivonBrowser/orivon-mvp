// What a page reads from IPFS through orivon.use while its tab carries a tunnel choice leaves by that tunnel and by no other. Two
// tabs are open at once, one set to Nym and one to the person's own proxy, each on its own website, and each website asks for a
// file only one tunnel's gateway holds. The gateway has one name, which each tunnel maps to its own server and the shell's own
// network maps to a decoy on the same port, so the file a page was handed says which tunnel carried the read, and a read that
// skipped the tunnel lands on the decoy, which is never asked. The page that reads for a tunnelled tab follows the person's gateways row: the first launch has it On, and a second, on a fresh
// profile with the row on Ask as it starts, reads nothing and asks no gateway.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-ipfs-tab-tunnel.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { READER_HOST, ipfsGatewayEnv, startNamedGateway, tunnelGatewayNames } from '../../../../test/support/ipfs-gateway-names.js'
import { EMPTY_WASM, FAKE_NYM_MODULE } from '../../../../test/app-behaviours/nym-stand-in.js'
import { FRESH_LOAD_ORDER } from '../../../../test/support/load-order-support.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID } from '../integration/tests/ipfs-rows.test-helpers.js'
import { encodeLoadOrder } from '../../../protocols/resolution/load-order.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { activeTabInfo, delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { IPFS_TUNNEL_DECLARATION_ID } from '../tunnel/declaration.js'
import { grantCode, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'

const CODE = 'IPFS_0_1'
/** The read group alone: a page that asks for more than it holds is asked a question, and none is wanted here. */
const READ = { groups: ['read'] } as const
const GATEWAY = 'gw.tab.test'
const SITE_NYM = 'nym-page.tab.test'
const SITE_PROXY = 'proxy-page.tab.test'
const VIA_NYM = 'a file only the gateway behind Nym holds'
const VIA_PROXY = 'a file only the gateway behind the proxy holds'

let dir: string
let socks: Socks5Fixture
let pages: Server
let pageScript = ''
let decoy: Awaited<ReturnType<typeof startFixtureGateway>>
let viaNym: Awaited<ReturnType<typeof startFixtureGateway>>
let viaProxy: Awaited<ReturnType<typeof startFixtureGateway>>
let decoyPort: string
let nymLog: string
let nymConfig: string
let moduleDir: string
let launchedApp: ElectronApplication | undefined
let chrome: Page
/** The shell a test started. */
const shell = (): ElectronApplication => {
  if (launchedApp === undefined) throw new Error('the shell was not started')
  return launchedApp
}

/** What the websites are served by: one server for both, whatever the name it was reached by, and the script `asPage` runs. */
async function startPages (): Promise<number> {
  pages = createServer((request, response) => {
    if ((request.url ?? '/').split('?')[0] === '/__as-page-script.js') {
      response.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(pageScript)
      return
    }
    const name = (request.headers.host ?? '').split(':')[0] ?? ''
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html><title>${name}</title><body>${name}</body>`)
  })
  await new Promise<void>((resolve) => { pages.listen(0, '127.0.0.1', resolve) })
  return (pages.address() as AddressInfo).port
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-tab-tunnel-reads-e2e-'))
  moduleDir = join(dir, 'module')
  mkdirSync(moduleDir)
  writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
  writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
  decoy = await startNamedGateway({})
  viaNym = await startNamedGateway({ nym: VIA_NYM })
  viaProxy = await startNamedGateway({ proxy: VIA_PROXY })
  decoyPort = new URL(decoy.url).port
  const pagesPort = await startPages()
  nymLog = join(dir, 'fake.log')
  writeFileSync(nymLog, '')
  nymConfig = join(dir, 'fake.json')
  writeFileSync(nymConfig, JSON.stringify({
    log: nymLog,
    targets: {
      ...tunnelGatewayNames(viaNym),
      [`${GATEWAY}:${decoyPort}`]: { host: '127.0.0.1', port: Number(new URL(viaNym.url).port) },
      [`${SITE_NYM}:${decoyPort}`]: { host: '127.0.0.1', port: pagesPort }
    }
  }))
  socks = await startSocks5Fixture({
    preferAuth: true,
    names: {
      ...tunnelGatewayNames(viaProxy),
      [`${GATEWAY}:${decoyPort}`]: { host: '127.0.0.1', port: Number(new URL(viaProxy.url).port) },
      [`${SITE_PROXY}:${decoyPort}`]: { host: '127.0.0.1', port: pagesPort }
    }
  })
}, 60_000)

/** Starts the shell on a fresh profile whose gateways row is `gatewaysOn` (On: the person said yes to the gateways; otherwise on Ask, as a fresh profile has it), closing the one a test before it left. */
async function launchApp (gatewaysOn: boolean): Promise<ElectronApplication> {
  await launchedApp?.close().catch(() => {})
  const launched = await launchShell({
    env: {
      ORIVON_TEST_NYM_MODULE: moduleDir,
      ORIVON_TEST_NYM_FAKE: nymConfig,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(decoy),
      ORIVON_TEST_DOH: `http://${GATEWAY}:${decoyPort}/dns-query`
    },
    args: [`--host-resolver-rules=MAP ${GATEWAY} 127.0.0.1, MAP ${SITE_NYM} 127.0.0.1, MAP ${SITE_PROXY} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir: string) => {
      // The page that reads for a website on a tunnel follows the gateways row, which is on Ask in a fresh profile and lets none of a site's code through; the node stays off as the launch leaves it.
      const values: Record<string, string> = { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` }
      if (gatewaysOn) values['web3.loadOrder'] = encodeLoadOrder(FRESH_LOAD_ORDER.map((row) => row.id === GATEWAYS_ROW_ID ? { ...row, mode: 'on' as const } : row.id === NODE_ROW_ID ? { ...row, mode: 'off' as const } : row))
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values }))
    }
  })
  launchedApp = launched.app
  chrome = launched.chrome
  expect(await verifierListening(launched.app)).toBe(true)
  return launched.app
}

afterAll(async () => {
  await launchedApp?.close().catch(() => {})
  await decoy.close()
  await viaNym.close()
  await viaProxy.close()
  await socks.close()
  await new Promise<void>((resolve) => { pages.close(() => { resolve() }); pages.closeAllConnections() })
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * Waits until the row of the page that reads for a website on a tunnel is in the profile's registry in `state`: the package's rows arrive when the first start's pass has added the packets (42 to
 * 50 s on the heavy server, a few seconds here), and the row follows the gateways row, so a call made before then finds no provider whatever the person chose. It returns as soon as the row is so.
 */
async function tunnelRowIs (state: 'on' | 'off'): Promise<void> {
  const userData = await shell().evaluate(({ app: electron }) => electron.getPath('userData'))
  const found = await waitFor(async () => readInstalledEntries(userData).find((entry) => entry.declaration?.id === IPFS_TUNNEL_DECLARATION_ID)?.state === state, 150_000)
  expect(found, `the row that reads for a website on a tunnel is ${state}: ${JSON.stringify(readInstalledEntries(userData).filter((entry) => entry.declaration?.id === IPFS_TUNNEL_DECLARATION_ID).map((entry) => entry.state))}`).toBe(true)
}

/** Gives the tab the choice through the test seam, the way the tunnel button will, before it navigates. */
async function giveChoice (tabId: string, choice: 'nym' | 'socks5'): Promise<void> {
  const done = await shell().evaluate((_electron, [id, value]) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string | null) => boolean } }).__orivonDevTabTunnel?.set(id as string, value as string), [tabId, choice])
  expect(done, 'the test seam found the tab').toBe(true)
}

/** The website at `name`, holding the read group of IPFS as an Allow would leave it, shown in the active tab. */
async function openSite (name: string): Promise<{ server: AppServer, view: Page }> {
  const origin = `http://${name}:${decoyPort}`
  await registerBareSite(shell(), origin, name)
  expect(await grantCode(shell(), origin, CODE, READ.groups)).toEqual(['read'])
  const view = await visit(shell(), chrome, `${origin}/`)
  const server: AppServer = { origin, setAsPageScript: (js) => { pageScript = js }, close: async () => {} }
  return { server, view }
}

it('[app:tab-tunnel-page-reads-leave-through-the-tunnel] [app:network-node-tunnel-only-is-asked-only-for-a-tunnelled-call] a page read from IPFS in a tab set to Nym, and one in a tab set to the proxy, are each served through that tunnel and never directly', async () => {
  await launchApp(true)
  await tunnelRowIs('on')
  const nymTab = (await activeTabInfo(chrome)).activeId as string
  await giveChoice(nymTab, 'nym')
  const nym = await openSite(SITE_NYM)
  expect(await waitFor(async () => (await activeTabInfo(chrome)).title === SITE_NYM, 30_000), 'the website in the Nym tab arrived through Nym').toBe(true)
  const fromNym = await runCode(nym.server, nym.view, CODE, [{ fn: 'get', args: [viaNym.roots['nym']!] }, { fn: 'get', args: [viaProxy.roots['proxy']!] }], READ)
  const [nymFile, notThere] = fromNym.steps
  expect(nymFile?.ok && textOf(nymFile.value), 'the file behind Nym was read').toBe(VIA_NYM)
  expect(notThere, 'the file behind the proxy is not reachable from a Nym tab').toEqual({ ok: false, code: 'unavailable' })

  await chrome.click('#new-tab')
  const proxyTab = (await activeTabInfo(chrome)).activeId as string
  expect(proxyTab).not.toBe(nymTab)
  await giveChoice(proxyTab, 'socks5')
  const proxied = await openSite(SITE_PROXY)
  expect(await waitFor(async () => (await activeTabInfo(chrome)).title === SITE_PROXY, 30_000), 'the website in the proxy tab arrived through the proxy').toBe(true)
  const fromProxy = await runCode(proxied.server, proxied.view, CODE, [{ fn: 'get', args: [viaProxy.roots['proxy']!] }, { fn: 'get', args: [viaNym.roots['nym']!] }], READ)
  const [proxyFile, notBehind] = fromProxy.steps
  expect(proxyFile?.ok && textOf(proxyFile.value), 'the file behind the proxy was read').toBe(VIA_PROXY)
  expect(notBehind, 'the file behind Nym is not reachable from a proxy tab').toEqual({ ok: false, code: 'unavailable' })

  expect(viaNym.requests.some((request) => request.includes(viaNym.roots['nym']!)), 'the gateway behind Nym was asked').toBe(true)
  expect(viaProxy.requests.some((request) => request.includes(viaProxy.roots['proxy']!)), 'the gateway behind the proxy was asked').toBe(true)
  expect(readFileSync(nymLog, 'utf8'), 'Nym carried the gateway name').toContain(`${READER_HOST}:443`)
  expect(socks.requests.find((request) => request.destination === READER_HOST)?.userId, 'the proxy carried it, signed in with credentials of its own').toBeDefined()
  await delay(1000)
  expect(decoy.requests, 'nothing was ever read directly').toEqual([])
}, 6 * QA_TEST_TIMEOUT_MS)

it('[app:ipfs-tunnel-reads-follow-the-gateways-row] a page in a tab set to Nym reads nothing from IPFS while the gateways row is on Ask, as a fresh profile has it, and no gateway is asked, through Nym or directly', async () => {
  await launchApp(false)
  await tunnelRowIs('off')
  const nymTab = (await activeTabInfo(chrome)).activeId as string
  await giveChoice(nymTab, 'nym')
  const nym = await openSite(SITE_NYM)
  expect(await waitFor(async () => (await activeTabInfo(chrome)).title === SITE_NYM, 30_000), 'the website in the Nym tab arrived through Nym').toBe(true)
  const gatewayLines = (): number => readFileSync(nymLog, 'utf8').split('\n').filter((line) => line.includes(`${READER_HOST}:443`)).length
  const asked = { gateway: viaNym.requests.length, nym: gatewayLines() }
  const fromNym = await runCode(nym.server, nym.view, CODE, [{ fn: 'get', args: [viaNym.roots['nym']!] }], READ)
  expect(fromNym, 'a site\'s code on a tunnel has no page to ask the person on, so with the gateways on Ask nothing provides IPFS_0_1 for it').toEqual({ functions: null, steps: [] })
  await delay(1000)
  expect(viaNym.requests.length, 'the gateway behind Nym was not asked').toBe(asked.gateway)
  expect(gatewayLines(), 'Nym carried no connection to a gateway').toBe(asked.nym)
  expect(decoy.requests, 'nothing was ever read directly').toEqual([])
}, 6 * QA_TEST_TIMEOUT_MS)

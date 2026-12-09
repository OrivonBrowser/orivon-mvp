// A website that has a tunnel of its own (a site on a name, in a tab that carries a tunnel choice), asking BTC_NET_0_1 while the browser's nodes stay direct (the person left
// "Use tunnel to run network nodes" off and the browser as a whole is on no tunnel). A network node is a hosted integration: a site on a tunnel is answered by a second copy of its
// host that runs on that tunnel's route, so the explorer is asked through the tunnel and never by this computer's address. The node is the Esplora-style node page of
// test/apps/integrations/node-pages/btc/, installed from a site of the rig with the one https pattern it needs, and the explorer's name is one only that page is given. Two
// explorer fixtures stand for the same name: the launch maps the name to the first (the way the node's own host reaches it, direct), and the tunnel's fixture maps it to the second.
// The control, a site in an ordinary tab, is answered from the first and the second is never asked; the site in a tab that carries a tunnel choice is answered from the second, the
// tunnel is asked for the explorer by name, and the first is not asked again.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-btc-net-tunnel-site.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { TIP_HEIGHT, startEsploraFixture } from '../support/esplora-fixture.js'
import { serverIdentity } from '../support/integration-servers.js'
import { defaultRowsOff } from '../support/launch-env.mjs'
import type { EsploraFixture } from '../support/esplora-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { visit } from '../support/qa-helpers.js'
import { activeTabInfo, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'
import { grantCode, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { NAMED_HOST_RULES, registerBareSite, startAppServer, underName } from './use-support.js'

const READONLY = 'BTC_NET_0_1_READONLY'
/** The site that offers the node, and the one explorer name its https pattern lets it reach. */
const NODE_SITE = 'btcnodetunnel.eth'
const NODE_ORIGIN = `https://${NODE_SITE}`
const EXPLORER = 'esplora.tunnel-site.test'
/** The rows a run starts off, and the nodes package's: its own Bitcoin node answers the same code first and reaches explorers by the names it ships, which no fixture here serves, so the node page is the one BTC_NET_0_1 row. */
const ROWS_OFF = `${defaultRowsOff(process.env)},orivon.nodes`

let app: ElectronApplication
let chrome: Page
let rig: Rig
let direct: EsploraFixture
let viaTunnel: EsploraFixture
let identity: ReturnType<typeof serverIdentity>
let socks: Socks5Fixture
const servers: AppServer[] = []
let ordinary: AppServer
let tunnelled: AppServer

beforeAll(async () => {
  // One certificate for both fixtures, so the browser trusts what answers behind the tunnel as it trusts what answers direct.
  identity = serverIdentity([EXPLORER])
  direct = await startEsploraFixture({ tls: identity })
  viaTunnel = await startEsploraFixture({ tls: identity })
  // Two sites under the name the browser maps to this computer, so each is a website that can go through a tunnel; the SOCKS5 fixture answers for both.
  ordinary = underName(await startAppServer())
  tunnelled = underName(await startAppServer())
  servers.push(ordinary, tunnelled)
  const reached = (site: AppServer): Record<string, { host: string, port: number }> => ({ [new URL(site.origin).host]: { host: '127.0.0.1', port: Number(new URL(site.origin).port) } })
  const explorers = { [`${EXPLORER}:443`]: { host: '127.0.0.1', port: viaTunnel.port } }
  socks = await startSocks5Fixture({ preferAuth: true, names: { ...reached(ordinary), ...reached(tunnelled), ...explorers } })

  // The node is installed on a profile of its own first, with the browser on no tunnel (the install reads the site from the fixture gateway), and the tunnel the tabs may choose is set before the run.
  const capabilities = { net: { https: { connect: [`${EXPLORER}:443`] } } }
  rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: `https://${EXPLORER}`, capabilities })) }, {})
  const names = { [NODE_SITE]: 'v1' }
  const owners = ownedByPublisher(NODE_SITE)
  const installing = await launchPhase(rig, { names, owners, env: { ORIVON_TEST_ROWS_OFF: ROWS_OFF } })
  await devGrant(installing, grantRequest(NODE_ORIGIN, manifestOf('app.orivon.integrations.btc-tunnel', 'Node page site')))
  const installed = await seam<{ outcome: string }>(installing, 'install', `${NODE_ORIGIN}/`, ['node'])
  if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
  const profile = profileOf(installing)
  await closeElectronApp(installing, APP_CLOSE_RACE_MS, { keepProfile: true })
  const file = join(profile, 'settings.json')
  const held = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...held, values: { ...held.values, 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))

  app = await launchPhase(rig, { names, owners, reuse: profile, args: [NAMED_HOST_RULES], env: { ...identity.env({ [`${EXPLORER}:443`]: direct.port }), ORIVON_TEST_ROWS_OFF: ROWS_OFF } })
  chrome = findChrome(app)
}, 240_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rig?.close()
  await socks?.close()
  await viaTunnel?.close()
  await direct?.close()
  identity?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Opens a tab that carries the tunnel choice `socks5` and leaves it in front. */
async function tunnelledTab (): Promise<void> {
  await chrome.click('#new-tab')
  const id = (await activeTabInfo(chrome)).activeId as string
  const done = await app.evaluate((_electron, tab) => (globalThis as unknown as { __orivonDevTabTunnel?: { set: (tab: string, choice: string | null) => boolean } }).__orivonDevTabTunnel?.set(tab as string, 'socks5'), id)
  expect(done, 'the test seam found the tab').toBe(true)
  expect(await waitFor(async () => (await activeTabInfo(chrome)).activeId === id)).toBe(true)
}

/** The site registered as a Web3site that holds the read profile, and opened in the tab in front. */
async function open (site: AppServer, id: string): Promise<Page> {
  await registerBareSite(app, site.origin, id)
  expect(await grantCode(app, site.origin, READONLY, ['read'])).toEqual(['read'])
  return await visit(app, chrome, `${site.origin}/`)
}

it('[app:btc-net-0-1-reads-utxos-after-the-grant] a site in an ordinary tab is answered by the node direct, and one in a tab with a tunnel choice by the node\'s copy on that tunnel, which asks the explorer through the tunnel alone', async () => {
  const controlView = await open(ordinary, 'btc-tunnel-control')
  const control = await runCode(ordinary, controlView, READONLY, [{ fn: 'getBlockHeight' }])
  expect(control.steps).toEqual([{ ok: true, value: TIP_HEIGHT }])
  const asked = direct.requests.length
  expect(asked, 'the node asked the explorer on its own route').toBeGreaterThan(0)
  expect(viaTunnel.requests.length, 'the explorer behind the tunnel was not asked for the ordinary tab\'s site').toBe(0)
  expect(socks.requests.filter((request) => request.destination === EXPLORER), 'and the tunnel was not asked for it').toEqual([])

  await tunnelledTab()
  const tunnelledView = await open(tunnelled, 'btc-tunnel-site')
  const run = await runCode(tunnelled, tunnelledView, READONLY, [{ fn: 'getBlockHeight' }])
  // With a host per route, the copy of the node on the site's tunnel answers, so the read arrives and comes from the explorer the tunnel reaches.
  expect(run.steps).toEqual([{ ok: true, value: TIP_HEIGHT }])
  const reached = socks.requests.filter((request) => request.destination === EXPLORER)
  expect(reached.length, 'the tunnel was asked for the explorer').toBeGreaterThan(0)
  expect(reached.every((request) => request.port === 443 && request.addressType === 'domain' && request.command === 'connect'), 'by name, unresolved, over https').toBe(true)
  expect(viaTunnel.requests.some((request) => request.url === '/blocks/tip/height'), 'and the explorer behind it answered the tip').toBe(true)
  // With the nodes package's own Bitcoin node off, the node page is the only one that answers: the tunnel was asked for the explorer and for the two sites, and for nothing else.
  const siteHosts = [ordinary, tunnelled].map((site) => new URL(site.origin).hostname)
  expect(socks.requests.map((request) => request.destination).filter((name) => name !== EXPLORER && !siteHosts.includes(name)), 'and for no other name').toEqual([])
  expect(direct.requests.length, 'while nothing of the site on the tunnel left by the direct route').toBe(asked)
}, 120_000)

// A node a site offers as a page, asked by a website that has a tunnel of its own. The node is a hosted integration that declares a socket, so what its host opens leaves by the route of
// its host; a website on a tunnel is answered by a second copy of its host that runs on that tunnel's route (a host per route), and by no other: the copy starts at the first such call, the host the node has on its own route is not asked
// for it, and the site that is in no tunnel is still answered by that own host. The browser as a whole is on no tunnel and the person's nodes setting is off, so a call that
// the own host answered for the site on the tunnel would send what the site asked out by this computer's address; the pool's reading shows which hosts exist, each with the
// route it is on, and the tunnel's fixture shows the site's own requests arrived through it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-site-eth-node.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { visit } from '../support/qa-helpers.js'
import { activeTabInfo, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { connectCapabilities } from '../apps/integrations/site-files.mjs'
import { grantCode, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { NAMED_HOST_RULES, registerBareSite, startAppServer, underName } from './use-support.js'
import { seam } from './channel-support.js'

const READ = 'ETH_NET_0_1_READONLY'

interface Reading { readonly hosts: ReadonlyArray<{ readonly principal: string, readonly route?: string }> }

let rig: Rig
let app: ElectronApplication
let chrome: Page
let socks: Socks5Fixture
let origin: string
let node: string
const servers: AppServer[] = []
let ordinary: AppServer
let tunnelled: AppServer

beforeAll(async () => {
  rig = await startRig({ v1: await withDeclaredTree(ethNodePageSiteFiles({ uses: [], capabilities: connectCapabilities('127.0.0.1:9') })) }, {})
  origin = `https://${rig.gateway.roots['v1']!}.ipfs.orivon`
  node = integrationPrincipal(origin, 'node') ?? ''
  // Two sites under the name the browser maps to this computer, so each is a website that can go through a tunnel; the SOCKS5 fixture answers for both.
  ordinary = underName(await startAppServer())
  tunnelled = underName(await startAppServer())
  servers.push(ordinary, tunnelled)
  const reached = (site: AppServer): Record<string, { host: string, port: number }> => ({ [new URL(site.origin).host]: { host: '127.0.0.1', port: Number(new URL(site.origin).port) } })
  socks = await startSocks5Fixture({ preferAuth: true, names: { ...reached(ordinary), ...reached(tunnelled) } })
  app = await launchPhase(rig, {
    names: {},
    args: [NAMED_HOST_RULES],
    seed: (dir) => {
      const file = join(dir, 'settings.json')
      const held = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
      writeFileSync(file, JSON.stringify({ ...held, values: { ...held.values, 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
    }
  })
  chrome = findChrome(app)
  await devGrant(app, grantRequest(origin, manifestOf('app.orivon.integrations.tunnel-site', 'Node site')))
  const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, ['node'])
  if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
  // Placed first among the providers of its code, so a site's call is the node's to answer.
  const row = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${origin}#node`)
  const placed = await seam<{ ok: boolean }>(app, 'place', `${origin}#node`, row?.key ?? '', 0)
  if (!placed.ok) throw new Error('the node was not placed first')
}, 240_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await socks.close()
  await rig.close()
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

/** The site registered as a Web3site that holds the read profile of the Ethereum code, and opened in the tab in front. */
async function open (site: AppServer, id: string): Promise<Page> {
  await registerBareSite(app, site.origin, id)
  expect(await grantCode(app, site.origin, READ, ['read'])).toEqual(['read'])
  return await visit(app, chrome, `${site.origin}/`)
}

const routesOfNode = async (): Promise<Array<string | undefined>> => (await seam<Reading>(app, 'poolReading')).hosts.filter((host) => host.principal === node).map((host) => host.route)

it('[app:eth-net-0-1-reads-balances-after-the-grant] a site in a tab with a tunnel choice is answered by a copy of the node on that tunnel and no host of the node\'s own route is started for it, and a site in an ordinary tab is answered by the node\'s own host', async () => {
  expect(await routesOfNode(), 'no host of the node runs before a call asks for one').toEqual([])

  await tunnelledTab()
  const tunnelledView = await open(tunnelled, 'eth-tunnel-site')
  const run = await runCode(tunnelled, tunnelledView, READ, [{ fn: 'blockNumber' }])
  expect(run.steps[0]?.ok, `the site on the tunnel was answered (${JSON.stringify(run.steps)})`).toBe(true)
  expect(await routesOfNode(), 'by one host of the node, on the tunnel\'s route, and none on the node\'s own').toEqual(['socks5'])
  expect(socks.requests.some((request) => request.destination === new URL(tunnelled.origin).hostname), 'the tunnel carried the site\'s own request').toBe(true)

  await chrome.click('#new-tab')
  const ordinaryView = await open(ordinary, 'eth-tunnel-control')
  const control = await runCode(ordinary, ordinaryView, READ, [{ fn: 'blockNumber' }])
  expect(control.steps[0]?.ok, `the site in no tunnel was answered (${JSON.stringify(control.steps)})`).toBe(true)
  expect(new Set(await routesOfNode()), 'by the node\'s own host, which runs beside the copy on the tunnel').toEqual(new Set([undefined, 'socks5']))
}, 240_000)

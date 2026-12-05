// A website that has a tunnel of its own (a site on a name, in a tab that carries a tunnel choice), asking BTC_NET_0_1 while the browser's nodes stay direct (the person left
// "Use tunnel to run network nodes" off and the browser as a whole is on no tunnel). The Bitcoin node the browser ships is a hosted integration: a site on a tunnel is answered
// by a second copy of its host that runs on that tunnel's route, so the explorer is asked through the tunnel and never by this computer's address. Two explorer fixtures stand
// for the same names: the launch maps the names to the first (the way the node's own host reaches them, direct), and the tunnel's fixture maps them to the second. The control, a
// site in an ordinary tab, is answered from the first and the second is never asked; the site in a tab that carries a tunnel choice is answered from the second, the tunnel is asked
// for the explorer by name, and the first is not asked again.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-btc-net-tunnel-site.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ESPLORA_NAMES, TIP_HEIGHT, startEsploraNames } from '../support/esplora-fixture.js'
import { serverIdentity } from '../support/integration-servers.js'
import type { EsploraNames } from '../support/esplora-fixture.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { activeTabInfo, waitFor } from '../support/smoke-helpers.mjs'
import { grantCode, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { NAMED_HOST_RULES, registerBareSite, startAppServer, underName } from './use-support.js'

const READONLY = 'BTC_NET_0_1_READONLY'

let app: ElectronApplication
let chrome: Page
let direct: EsploraNames
let viaTunnel: EsploraNames
let identity: ReturnType<typeof serverIdentity>
let socks: Socks5Fixture
const servers: AppServer[] = []
let ordinary: AppServer
let tunnelled: AppServer

beforeAll(async () => {
  // One certificate for both fixtures, so the browser trusts what answers behind the tunnel as it trusts what answers direct.
  identity = serverIdentity([...ESPLORA_NAMES])
  direct = await startEsploraNames({ identity })
  viaTunnel = await startEsploraNames({ identity })
  // Two sites under the name the browser maps to this computer, so each is a website that can go through a tunnel; the SOCKS5 fixture answers for both.
  ordinary = underName(await startAppServer())
  tunnelled = underName(await startAppServer())
  servers.push(ordinary, tunnelled)
  const reached = (site: AppServer): Record<string, { host: string, port: number }> => ({ [new URL(site.origin).host]: { host: '127.0.0.1', port: Number(new URL(site.origin).port) } })
  const explorers = { [`${ESPLORA_NAMES[0]}:443`]: { host: '127.0.0.1', port: viaTunnel.first.port }, [`${ESPLORA_NAMES[1]}:443`]: { host: '127.0.0.1', port: viaTunnel.second.port } }
  socks = await startSocks5Fixture({ preferAuth: true, names: { ...reached(ordinary), ...reached(tunnelled), ...explorers } })
  const launched = await launchShell({
    args: [NAMED_HOST_RULES],
    env: direct.env,
    seedProfile: async (userDataDir: string) => { writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } })) }
  })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await socks.close()
  await viaTunnel.close()
  await direct.close()
  identity.close()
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
  const asked = direct.first.requests.length
  expect(asked, 'the node asked the explorer on its own route').toBeGreaterThan(0)
  expect(viaTunnel.first.requests.length + viaTunnel.second.requests.length, 'the explorer behind the tunnel was not asked for the ordinary tab\'s site').toBe(0)
  expect(socks.requests.filter((request) => (ESPLORA_NAMES as readonly string[]).includes(request.destination)), 'and the tunnel was not asked for it').toEqual([])

  await tunnelledTab()
  const tunnelledView = await open(tunnelled, 'btc-tunnel-site')
  const run = await runCode(tunnelled, tunnelledView, READONLY, [{ fn: 'getBlockHeight' }])
  // Q-N6 with a host per route: the copy of the node on the site's tunnel answers, so the read arrives and comes from the explorer the tunnel reaches.
  expect(run.steps).toEqual([{ ok: true, value: TIP_HEIGHT }])
  const reached = socks.requests.filter((request) => (ESPLORA_NAMES as readonly string[]).includes(request.destination))
  expect(reached.length, 'the tunnel was asked for the explorer').toBeGreaterThan(0)
  expect(reached.every((request) => request.port === 443 && request.addressType === 'domain' && request.command === 'connect'), 'by name, unresolved, over https').toBe(true)
  const behind = [...viaTunnel.first.requests, ...viaTunnel.second.requests]
  expect(behind.some((request) => request.url === '/blocks/tip/height'), 'and the explorer behind it answered the tip').toBe(true)
  expect(direct.first.requests.length, 'while nothing of the site on the tunnel left by the direct route').toBe(asked)
}, 120_000)

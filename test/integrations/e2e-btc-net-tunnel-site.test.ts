// A website that has a tunnel of its own (a site on a name, in a tab that carries a tunnel choice), asking BTC_NET_0_1 while the browser's nodes stay direct (the person left "Use tunnel to run network nodes" off and the
// browser as a whole is on no tunnel). The Bitcoin node the browser ships runs as a hidden page of its own origin, so its requests leave by the route of that origin
// and a hosted integration answers a site on a tunnel only while its own origin is on that same tunnel (`checkFor` in `src/main/standards/hosted-providers.ts`): the
// control, a site in an ordinary tab, is answered, and the site in a tab that carries a tunnel choice is told the node is `unavailable` and the explorer is never asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-btc-net-tunnel-site.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { TIP_HEIGHT, startEsploraNames } from '../support/esplora-fixture.js'
import type { EsploraNames } from '../support/esplora-fixture.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { activeTabInfo, waitFor } from '../support/smoke-helpers.mjs'
import { grantCode, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { NAMED_HOST_RULES, registerBareSite, startAppServer, underName } from './use-support.js'

const READONLY = 'BTC_NET_0_1_READONLY'

let app: ElectronApplication
let chrome: Page
let names: EsploraNames
let socks: Socks5Fixture
const servers: AppServer[] = []
let ordinary: AppServer
let tunnelled: AppServer

beforeAll(async () => {
  names = await startEsploraNames()
  // Two sites under the name the browser maps to this computer, so each is a website that can go through a tunnel; the SOCKS5 fixture answers for both.
  ordinary = underName(await startAppServer())
  tunnelled = underName(await startAppServer())
  servers.push(ordinary, tunnelled)
  const reached = (site: AppServer): Record<string, { host: string, port: number }> => ({ [new URL(site.origin).host]: { host: '127.0.0.1', port: Number(new URL(site.origin).port) } })
  socks = await startSocks5Fixture({ preferAuth: true, names: { ...reached(ordinary), ...reached(tunnelled) } })
  const launched = await launchShell({
    args: [NAMED_HOST_RULES],
    env: names.env,
    seedProfile: async (userDataDir: string) => { writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } })) }
  })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await socks.close()
  await names.close()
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

it('[app:btc-net-0-1-reads-utxos-after-the-grant] a site in an ordinary tab is answered by the node, and one in a tab with a tunnel choice is told it is unavailable while the nodes stay direct', async () => {
  const controlView = await open(ordinary, 'btc-tunnel-control')
  const control = await runCode(ordinary, controlView, READONLY, [{ fn: 'getBlockHeight' }])
  expect(control.steps).toEqual([{ ok: true, value: TIP_HEIGHT }])
  const asked = names.first.requests.length
  expect(asked).toBeGreaterThan(0)

  await tunnelledTab()
  const tunnelledView = await open(tunnelled, 'btc-tunnel-site')
  const run = await runCode(tunnelled, tunnelledView, READONLY, [{ fn: 'getBlockHeight' }])
  // Q-N6: a hosted node answers a site on a tunnel only while its own origin is on that tunnel, so with the nodes direct this reads `unavailable`.
  expect(run.steps).toEqual([{ ok: false, code: 'unavailable' }])
  expect(names.first.requests.length, 'the explorer was not asked for the site on the tunnel').toBe(asked)
}, 120_000)

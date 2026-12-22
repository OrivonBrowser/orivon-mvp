// A profile as an earlier build wrote it, started by this one: a website that was on the built-in tunnel is still on it, in the session that
// held its storage; the file records which installed tunnel the shared key stands for; and a website whose tunnel cannot run stops, with no
// request leaving directly. The Nym module is the stand-in `e2e-app-routed-nym` uses.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tunnel-older-profile.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { EMPTY_WASM, FAKE_NYM_MODULE } from './nym-stand-in.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { activeTabInfo, delay, waitFor } from '../support/smoke-helpers.mjs'

const ON_NYM = 'kept.nym.test'
const ON_GONE = 'gone.nym.test'
const TUNNEL = 'integration:https://site.example#tor'
const FIXTURES = join(import.meta.dirname, '../../src/main/route/tests/fixtures/older-profile')

interface Hosted { port: number, hits: () => number, close: () => Promise<void> }

async function host (title: string): Promise<Hosted> {
  let hits = 0
  const server: Server = createServer((_request, response) => { hits += 1; response.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${title}</title><body>${title}</body>`) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, hits: () => hits, close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) } }
}

let app: ElectronApplication
let chrome: Page
let decoy: Hosted
let real: Hosted
let profile = ''
const cleanups: Array<() => Promise<void> | void> = []
const address = (name: string): string => `http://${name}:${String(decoy.port)}/`

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-older-profile-e2e-'))
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
  const moduleDir = join(dir, 'module')
  mkdirSync(moduleDir)
  writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
  writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
  decoy = await host('direct')
  real = await host('tunnelled')
  cleanups.push(async () => { await decoy.close(); await real.close() })
  const logFile = join(dir, 'fake.log')
  writeFileSync(logFile, '')
  const configFile = join(dir, 'fake.json')
  const through = { host: '127.0.0.1', port: real.port }
  writeFileSync(configFile, JSON.stringify({ failStart: false, log: logFile, targets: { [`${ON_NYM}:${String(decoy.port)}`]: through, [`${ON_GONE}:${String(decoy.port)}`]: through } }))
  const launched = await launchShell({
    env: { ORIVON_TEST_NYM_MODULE: moduleDir, ORIVON_TEST_NYM_FAKE: configFile },
    args: [`--host-resolver-rules=MAP ${ON_NYM} 127.0.0.1, MAP ${ON_GONE} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: (userDataDir: string) => {
      profile = userDataDir
      const nym = `http://${ON_NYM}:${String(decoy.port)}`
      const gone = `http://${ON_GONE}:${String(decoy.port)}`
      writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [nym, gone], via: { [gone]: 'integration' }, off: [], apart: [nym], apartProxy: [], apartIntegration: [gone], apartDirect: [] }))
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.route.kind': 'nym', 'network.tunnel.everywhere': false } }))
      mkdirSync(join(userDataDir, 'integrations'), { recursive: true })
      writeFileSync(join(userDataDir, 'integrations', 'installed.json'), readFileSync(join(FIXTURES, 'installed.json')))
    }
  })
  app = launched.app
  chrome = launched.chrome
}, 240_000)

afterAll(async () => {
  await app.close().catch(() => {})
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Whether the page of `name` runs in the built-in tunnel's profile, under the session name earlier builds gave it: a plain-http site's is the one kept in memory. */
const inTunnelProfile = async (name: string): Promise<boolean> => await app.evaluate(({ session, webContents }, wanted) =>
  webContents.getAllWebContents().some((contents) => contents.getURL().includes(wanted) && contents.session === session.fromPartition('tunnel-profile-memory')), name)

it('keeps a website on the built-in tunnel, in the session that holds its storage', async () => {
  await clickAddressBarRetrying(chrome, address(ON_NYM))
  expect(await waitFor(async () => (await activeTabInfo(chrome)).title === 'tunnelled', 60_000), 'the page came through the tunnel').toBe(true)
  expect(await inTunnelProfile(ON_NYM)).toBe(true)
  expect(decoy.hits()).toBe(0)
}, 3 * QA_TEST_TIMEOUT_MS)

it('records which installed tunnel the shared key stands for', async () => {
  expect(await waitFor(() => (JSON.parse(readFileSync(join(profile, 'routes.json'), 'utf8')) as { tunnels?: unknown }).tunnels !== undefined)).toBe(true)
  expect((JSON.parse(readFileSync(join(profile, 'routes.json'), 'utf8')) as { tunnels: unknown }).tunnels).toEqual({ integration: TUNNEL })
})

it('stops a website whose tunnel cannot run, and sends nothing for it directly or through another tunnel', async () => {
  const before = real.hits()
  await clickAddressBarRetrying(chrome, address(ON_GONE))
  await delay(8_000)
  expect(decoy.hits(), 'nothing went direct').toBe(0)
  expect(real.hits(), 'and nothing went through the built-in tunnel in its place').toBe(before)
}, 3 * QA_TEST_TIMEOUT_MS)

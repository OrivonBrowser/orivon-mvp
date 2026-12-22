// Two installed tunnels on at once, one website on each and one on none, with a server on each tunnelled name's own address counting what
// reaches it directly. Each site arrives through its own tunnel and no other, and the direct count stays at zero while the tunnels
// are not yet on, start, are put to sleep, are ended and start again, lose their process, are switched off and are removed. A tunnel
// that is gone stops the site that picked it, in words that say so, and the other goes on.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-two-tunnels-at-once.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ThirdPartyTunnelSeam } from '../../src/main/dev/dev-third-party-tunnel.js'
import { namedRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/named-site.mjs'
import { ipfsGatewayEnv } from '../support/ipfs-gateway-names.js'
import { EMPTY_WASM, FAKE_NYM_MODULE } from '../app-behaviours/nym-stand-in.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { SITE_PUBLISHER, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'

const SITE_A = 'tunnela.eth'
const SITE_B = 'tunnelb.eth'
const ORIGIN_A = `https://${SITE_A}`
const ORIGIN_B = `https://${SITE_B}`
const A = integrationPrincipal(ORIGIN_A, 'relay') ?? ''
const B = integrationPrincipal(ORIGIN_B, 'relay') ?? ''
const WEB_A = 'on-a.test'
const WEB_B = 'on-b.test'
const NONE = 'on-none.test'

interface Hosted { readonly port: number, readonly hits: () => number, readonly close: () => Promise<void> }

async function host (title: string): Promise<Hosted> {
  let hits = 0
  const server: Server = createServer((_request, response) => { hits += 1; response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', connection: 'close' }).end(`<!doctype html><title>${title}</title><body>${title}</body>`) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, hits: () => hits, close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) } }
}

let dir: string
let rig: Rig
let app: ElectronApplication
let chrome: Page
let directA: Hosted
let directB: Hosted
let realA: Hosted
let realB: Hosted
let plain: Hosted
let nymLog: string
let visit = 0
const cleanups: Array<() => Promise<void> | void> = []

const tunnel = async <K extends keyof ThirdPartyTunnelSeam>(method: K, ...args: Parameters<ThirdPartyTunnelSeam[K]>): Promise<Awaited<ReturnType<ThirdPartyTunnelSeam[K]>>> =>
  await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevThirdPartyTunnel?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevThirdPartyTunnel
    if (found === undefined) throw new Error('the third-party tunnel seam is not in this build')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as Awaited<ReturnType<ThirdPartyTunnelSeam[K]>>

const urlOf = (name: string, hosted: Hosted): string => `http://${name}:${String(hosted.port)}/`
/** Opens a fresh address on `name`, so nothing shown before stands in for this load, and says whether `title` came. */
const shows = async (name: string, decoy: Hosted, title: string, ms = 60_000): Promise<boolean> => {
  visit += 1
  const url = `${urlOf(name, decoy)}v${String(visit)}`
  await clickAddressBarRetrying(chrome, url)
  return (await waitForTab(chrome, { address: url, title }, ms)).ok
}
const directHits = (): number => directA.hits() + directB.hits()
const throughTunnelOf = async (principal: string): Promise<string[]> => (await seam<Array<{ host: string }>>(app, 'call', principal, 'probeTargets')).map((entry) => entry.host)

async function install (origin: string, principal: string): Promise<void> {
  await devGrant(app, grantRequest(origin, manifestOf('app.orivon.integrations.tunnel', 'Named relay tunnel site')))
  const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, ['relay'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const started = await seam<{ ok: boolean }>(app, 'start', principal)
  expect(started.ok, JSON.stringify(started)).toBe(true)
}

/** The relay site of one tunnel: the other's files under a name and an id of its own. */
function siteFiles (label: string, names: Record<string, { host: string, port: number }>): Record<string, string> {
  const files = namedRelayTunnelSiteFiles({ names })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { id: string, name: string, integrations: Array<{ name: string }> }
  manifest.id = `${label}.tunnel.example`
  manifest.name = `Relay ${label} site`
  manifest.integrations[0]!.name = `Relay ${label}`
  return { ...files, '.well-known/orivon.json': JSON.stringify(manifest) }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-two-tunnels-e2e-'))
  const moduleDir = join(dir, 'module')
  mkdirSync(moduleDir)
  writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
  writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
  directA = await host('direct-leak-a')
  directB = await host('direct-leak-b')
  realA = await host('through-a')
  realB = await host('through-b')
  plain = await host('direct-none')
  rig = await startRig({
    a: await withDeclaredTree(siteFiles('a', { [WEB_A]: { host: '127.0.0.1', port: realA.port } })),
    b: await withDeclaredTree(siteFiles('b', { [WEB_B]: { host: '127.0.0.1', port: realB.port } }))
  }, {})
  nymLog = join(dir, 'fake.log')
  writeFileSync(nymLog, '')
  const nymConfig = join(dir, 'fake.json')
  writeFileSync(nymConfig, JSON.stringify({ log: nymLog, targets: {} }))
  cleanups.push(async () => { for (const hosted of [directA, directB, realA, realB, plain]) await hosted.close(); await rig.close() }, () => { rmSync(dir, { recursive: true, force: true }) })
  const launched = await launchShell({
    env: {
      ORIVON_TEST_NYM_MODULE: moduleDir,
      ORIVON_TEST_NYM_FAKE: nymConfig,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [SITE_A]: { contenthash: `ipfs://${rig.gateway.roots['a']!}`, owner: SITE_PUBLISHER }, [SITE_B]: { contenthash: `ipfs://${rig.gateway.roots['b']!}`, owner: SITE_PUBLISHER } }),
      ...ipfsGatewayEnv(rig.gateway)
    },
    args: [`--host-resolver-rules=MAP ${WEB_A} 127.0.0.1, MAP ${WEB_B} 127.0.0.1, MAP ${NONE} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir: string) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'web3.scoreProvider': rig.providerAddress } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  const listening = await waitFor(async () => await app.evaluate(() => { const fixtures = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; fixtures?.start?.(); return fixtures?.listening === true }), 30_000)
  if (!listening) throw new Error('the verifier host never reported listening')
}, 360_000)

afterAll(async () => {
  await app.close().catch(() => {})
  for (const cleanup of cleanups) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const originOf = (name: string, hosted: Hosted): string => urlOf(name, hosted).replace(/\/$/, '')

it('[two-tunnels] each website goes through the tunnel it picked, both on at once, and the one with no pick goes its own way', async () => {
  await install(ORIGIN_A, A)
  await install(ORIGIN_B, B)
  const [keyA, keyB] = [await tunnel('keyOf', A), await tunnel('keyOf', B)]
  expect(keyA).not.toBe(keyB)
  await tunnel('choose', originOf(WEB_A, directA), keyA)
  await tunnel('choose', originOf(WEB_B, directB), keyB)
  expect((await tunnel('facts', originOf(WEB_A, directA))).kind).toBe(keyA)

  expect(await shows(WEB_A, directA, 'through-a')).toBe(true)
  expect(await shows(WEB_B, directB, 'through-b')).toBe(true)
  expect(await shows(NONE, plain, 'direct-none')).toBe(true)
  expect(await throughTunnelOf(A)).toContain(WEB_A)
  expect(await throughTunnelOf(A), 'no tunnel carries another\'s site').not.toContain(WEB_B)
  expect(await throughTunnelOf(B)).toContain(WEB_B)
  expect(await throughTunnelOf(B)).not.toContain(WEB_A)
  expect(await throughTunnelOf(A), 'a site with no pick reaches no tunnel').not.toContain(NONE)
  expect(directHits()).toBe(0)
  expect(readFileSync(nymLog, 'utf8'), 'nor through the built-in tunnel').not.toContain('tcp ')
}, 8 * QA_TEST_TIMEOUT_MS)

it('[two-tunnels] a tunnel asleep or ended starts again for its site, which never goes direct or by the other', async () => {
  await seam(app, 'sleep', A)
  expect(await shows(WEB_A, directA, 'through-a')).toBe(true)
  await seam(app, 'end', B)
  expect(await shows(WEB_B, directB, 'through-b')).toBe(true)
  expect(await throughTunnelOf(B)).not.toContain(WEB_A)
  expect(directHits()).toBe(0)
}, 6 * QA_TEST_TIMEOUT_MS)

it('[two-tunnels] a tunnel whose process is lost leaves its site with the tunnel or refused, never direct', async () => {
  await app.evaluate(({ webContents }, site) => {
    for (const contents of webContents.getAllWebContents()) if (contents.getURL().startsWith(`${site}/`)) contents.forcefullyCrashRenderer()
  }, ORIGIN_A)
  await delay(500)
  await shows(WEB_A, directA, 'through-a', 30_000)
  expect(directHits()).toBe(0)
  expect(await throughTunnelOf(B)).not.toContain(WEB_A)
  expect(await shows(WEB_B, directB, 'through-b')).toBe(true)
}, 6 * QA_TEST_TIMEOUT_MS)

/** The words the tab shows for a load that was refused. */
const sheetText = async (): Promise<string> => {
  const texts = await Promise.all(app.windows().map(async (window) => await window.locator('body').textContent({ timeout: 1_000 }).catch(() => '')))
  return texts.join('\n')
}

const stopped = async (name: string, decoy: Hosted, title: string): Promise<void> => {
  expect(await shows(name, decoy, title, 8_000), 'the load fails').toBe(false)
  expect(await waitFor(async () => (await sheetText()).includes('which is not available'), 30_000), 'and says the tunnel is not available').toBe(true)
  expect(directHits()).toBe(0)
}

it('[two-tunnels] a tunnel switched off stops its site, and the other goes on', async () => {
  expect(await tunnel('switchOff', B)).toEqual({ ok: true })
  await delay(500)
  await stopped(WEB_B, directB, 'through-b')
  expect((await tunnel('facts', originOf(WEB_B, directB))).kind, 'it keeps its pick').toBe(await tunnel('keyOf', B))
  expect(await shows(WEB_A, directA, 'through-a')).toBe(true)
  expect(await throughTunnelOf(A)).not.toContain(WEB_B)
  expect(directHits()).toBe(0)
}, 6 * QA_TEST_TIMEOUT_MS)

it('[two-tunnels] a tunnel removed stops its site, with no other tunnel and no direct connection', async () => {
  const keyA = await tunnel('keyOf', A)
  expect(await tunnel('remove', A)).toEqual({ ok: true })
  await delay(500)
  await stopped(WEB_A, directA, 'through-a')
  expect((await tunnel('facts', originOf(WEB_A, directA))).kind).toBe(keyA)
  expect(await shows(NONE, plain, 'direct-none'), 'a site with no pick is where it was').toBe(true)
  expect(directHits()).toBe(0)
  expect(readFileSync(nymLog, 'utf8')).not.toContain('tcp ')
}, 6 * QA_TEST_TIMEOUT_MS)

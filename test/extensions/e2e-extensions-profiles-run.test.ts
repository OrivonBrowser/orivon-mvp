// The person's extensions run in the two profile sessions as they do in the default one, and each profile's run only while a
// website is open in it. With the whole browser on the tunnel:
//   - an MV2 extension's blocking webRequest listener (the way uBlock Origin blocks) cancels a fixture ad request from a page in
//     the tunnel profile, and from one in the direct profile, as it does from a page in the default session;
//   - while no website of the direct profile is open, the direct profile holds no extension and none of its copies makes a request;
//     opening one brings the extension back, and closing it takes it away again;
//   - the tunnel profile does the same: no extension, background page or worker while none of its websites is open.
// Fixtures: test/apps/extensions/webrequest-mv2/ (blocks /wr-ads/) and test/apps/extensions/profile-beacon/ (asks a server of the
// test for /beacon every 250 ms, naming its own copy).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extensions-profiles-run.test.ts
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import type { Server as HttpServer } from 'node:http'
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { seedExtensions } from '../support/extensions-fixtures.js'
import { selfSigned } from '../support/self-signed.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

const NAMES = { tunnelled: 'tunnelled.socks.test', direct: 'direct.socks.test', plain: 'plain.socks.test' } as const
type Name = keyof typeof NAMES
const TUNNEL = 'persist:proxy-profile'
const DIRECT = 'persist:direct-profile'
/** The extensions the profile holds: two with a background page, one with a service worker. */
const COPIES = 3

/** The page of a site: it waits until the extension's blocking listener is in force, then asks for a script the listener cancels. */
const PAGE = (title: string): string => `<!doctype html><title>${title}</title><body>${title}
<script>
(async () => {
  for (let n = 0; n < 150; n++) {
    try { await fetch('/wr-ads/ping?' + n, { cache: 'no-store' }) } catch { break }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  window.__listening = true
  const ad = document.createElement('script')
  ad.src = '/wr-ads/x.js'
  ad.onerror = () => { window.__adBlocked = true }
  ad.onload = () => { window.__adRan = true }
  document.body.appendChild(ad)
})()
</script></body>`

let socks: Socks5Fixture
let app: ElectronApplication
let chrome: Page
let dir: string
let beacon: HttpServer
const servers: Server[] = []
const ports = {} as Record<Name, number>
/** Every copy of the beacon extension that has asked, with the time of its last request. */
const beacons = new Map<string, number>()
let beaconId = ''

async function serve (title: string, tls: { cert: string, key: string }): Promise<{ port: number, decoy: number }> {
  const make = async (): Promise<number> => {
    const server = createServer(tls, (request, response) => {
      if (request.url?.startsWith('/dyn-ads') === true) response.writeHead(200, { 'content-type': 'application/javascript' }).end('window.__dynRan = true')
      else if (request.url?.startsWith('/wr-ads/x.js') === true) response.writeHead(200, { 'content-type': 'application/javascript' }).end('window.__adRan = true')
      else if (request.url?.startsWith('/wr-ads/') === true) response.writeHead(200, { 'content-type': 'text/plain' }).end('ad')
      else response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE(title))
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    servers.push(server)
    return (server.address() as AddressInfo).port
  }
  return { port: await make(), decoy: await make() }
}

const url = (name: Name): string => `https://${NAMES[name]}:${String(ports[name])}/`

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-extensions-profiles-run-e2e-'))
  beacon = createHttp((request, response) => {
    const copy = new URL(request.url ?? '/', 'http://x').searchParams.get('copy')
    if (copy !== null) beacons.set(copy, Date.now())
    response.writeHead(200, { 'access-control-allow-origin': '*' }).end('ok')
  })
  await new Promise<void>((resolve) => { beacon.listen(0, '127.0.0.1', resolve) })
  const beaconUrl = `http://127.0.0.1:${String((beacon.address() as AddressInfo).port)}/beacon`

  const tls = selfSigned(dir, Object.values(NAMES))
  const real: Partial<Record<Name, number>> = {}
  for (const name of Object.keys(NAMES) as Name[]) {
    const served = await serve(name, tls)
    ports[name] = served.decoy
    real[name] = served.port
  }
  socks = await startSocks5Fixture({
    preferAuth: true,
    names: {
      [`${NAMES.tunnelled}:${String(ports.tunnelled)}`]: { host: '127.0.0.1', port: real.tunnelled as number },
      [`${NAMES.plain}:${String(ports.plain)}`]: { host: '127.0.0.1', port: real.plain as number }
    }
  })
  const mapping = Object.values(NAMES).map((name) => `MAP ${name} 127.0.0.1`).join(', ')
  const origin = (name: Name): string => `https://${NAMES[name]}:${String(ports[name])}`
  const launched = await launchShell({
    sandbox: true,
    args: [`--host-resolver-rules=${mapping}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${tls.spki}`],
    seedProfile: async (userDataDir: string) => {
      mkdirSync(join(userDataDir, 'extensions'), { recursive: true })
      beaconId = seedExtensions(userDataDir, ['webrequest-mv2', 'profile-beacon', 'action-popup']).find((entry) => entry.name.includes('Beacon'))?.id ?? ''
      writeFileSync(join(userDataDir, 'extensions', 'profile-beacon', '1.0.0', 'config.js'), `self.BEACON_URL = ${JSON.stringify(beaconUrl)}\n`)
      // The whole browser is on the tunnel; one website is set to on and one to off, already apart, as a profile that has used both holds them.
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true } }))
      writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, origins: [origin('tunnelled')], off: [origin('direct')], apart: [origin('tunnelled')], apartDirect: [origin('direct')] }))
    }
  })
  app = launched.app
  chrome = launched.chrome
}, 240_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await socks.close()
  await new Promise<void>((resolve) => { beacon.close(() => { resolve() }); beacon.closeAllConnections() })
  for (const server of servers) await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function visit (name: Name): Promise<Page> {
  await clickAddressBarRetrying(chrome, url(name))
  expect((await waitForTab(chrome, { address: url(name), title: name })).ok).toBe(true)
  expect(await waitFor(() => findViewShowing(app, chrome, url(name)) !== undefined)).toBe(true)
  const view = findViewShowing(app, chrome, url(name)) as Page
  await view.waitForLoadState('load')
  return view
}

/** The name the beacon extension's copy in `partition` stored for itself, once its background page is up (waited for up to `within` ms). */
const copyIn = async (partition: string | undefined, within = 10_000): Promise<string> => {
  let found = ''
  await waitFor(async () => {
    found = await app.evaluate(async ({ session, webContents }, [name, id]) => {
      const target = name === undefined ? session.defaultSession : session.fromPartition(name)
      const page = webContents.getAllWebContents().find((wc) => !wc.isDestroyed() && wc.session === target && wc.getType() === 'backgroundPage' && wc.getURL().startsWith(`chrome-extension://${id}/`))
      return page === undefined ? '' : await page.executeJavaScript('new Promise((resolve) => chrome.storage.local.get("copy", (stored) => resolve(stored.copy || "")))') as string
    }, [partition, beaconId] as const)
    return found !== ''
  }, within).catch(() => false)
  return found
}

const flag = async (view: Page, name: string): Promise<boolean> => await view.evaluate((n) => Boolean((window as unknown as Record<string, unknown>)[n]), name)

/** The extensions a session holds, and the extension pages (background pages) that exist in it. */
const inSession = async (partition: string | undefined): Promise<{ extensions: number, backgrounds: number, workers: number }> => await app.evaluate(({ session, webContents }, name) => {
  const target = name === undefined ? session.defaultSession : session.fromPartition(name)
  return {
    extensions: target.extensions.getAllExtensions().length,
    workers: Object.values(target.serviceWorkers.getAllRunning()).filter((worker) => worker.scope.startsWith('chrome-extension://')).length,
    backgrounds: webContents.getAllWebContents().filter((wc) => !wc.isDestroyed() && wc.session === target && wc.getType() === 'backgroundPage').length
  }
}, partition)

const sessionNameOf = async (address: string): Promise<string> => await app.evaluate(({ webContents, session }, target) => {
  const contents = webContents.getAllWebContents().find((wc) => wc.getURL() === target)
  if (contents === undefined) return 'none'
  if (contents.session === session.defaultSession) return 'default'
  for (const name of ['persist:proxy-profile', 'persist:direct-profile']) if (contents.session === session.fromPartition(name)) return name
  return 'other'
}, address)

async function expectBlocked (name: Name, session: string): Promise<void> {
  const view = await visit(name)
  expect(await sessionNameOf(url(name)), `${name} lives in ${session}`).toBe(session)
  expect(await waitFor(async () => await flag(view, '__listening'), 60_000), 'the extension\'s blocking listener came into force').toBe(true)
  expect(await waitFor(async () => await flag(view, '__adBlocked')), 'the ad script was cancelled').toBe(true)
  expect(await flag(view, '__adRan'), 'the cancelled script never ran').toBe(false)
}

it('[app:extensions-run-in-the-profiles] a blocking webRequest listener cancels a request from a page in the default session, in the tunnel profile and in the direct profile', async () => {
  await expectBlocked('plain', 'default')
  await expectBlocked('tunnelled', TUNNEL)
  await expectBlocked('direct', DIRECT)
  expect(socks.requests.some((request) => request.destination === NAMES.tunnelled), 'the tunnelled site went through the tunnel').toBe(true)
}, 4 * QA_TEST_TIMEOUT_MS)

it('[app:extensions-run-in-the-profiles] with the whole browser on the tunnel, the direct profile holds no extension, and none of its copies makes a request, while no website of it is open', async () => {
  // The only tab is on a website of the direct profile: its copies run.
  expect(await inSession(DIRECT)).toMatchObject({ extensions: COPIES })
  const directCopy = await copyIn(DIRECT)
  expect(directCopy).toMatch(/^[a-z0-9]+$/)
  expect(new Set([await copyIn(undefined), directCopy]).size, 'each session has a copy of its own').toBe(2)
  const lastHeard = (): number => beacons.get(directCopy) ?? 0
  const heard = await waitFor(() => Date.now() - lastHeard() < 1_000)
  expect(heard, 'the direct profile\'s copy is asking while its website is open').toBe(true)

  // The only tab is sent to a page of an extension (by the extension itself): that is no website, so the direct profile's copies go.
  expect(await sessionNameOf(url('direct'))).toBe(DIRECT)
  expect(await waitFor(async () => (await inSession(DIRECT)).workers > 0, 20_000), 'the service worker of the third extension runs while the site is open').toBe(true)
  await inBeacon(DIRECT, SHOW_EXTENSION_PAGE)
  expect(await waitFor(async () => (await inSession(DIRECT)).extensions === 0, 20_000), 'a tab showing an extension keeps nothing running').toBe(true)
  expect(await waitFor(async () => (await inSession(DIRECT)).workers === 0, 20_000), 'and no service worker either').toBe(true)
  await visit('direct')
  expect(await waitFor(async () => (await inSession(DIRECT)).extensions === COPIES, 20_000), 'a website brings them back').toBe(true)

  // The only tab leaves the direct website for a plain one: no website of the direct profile is open, and its extensions go.
  await visit('plain')
  const silentSince = Date.now()
  await delay(3_000)
  expect(lastHeard() < silentSince, 'the direct profile\'s copy made no request after it was taken away').toBe(true)
  expect((await inSession(TUNNEL)).extensions, 'the tunnel profile has no website open and holds none').toBe(0)
  expect((await inSession(undefined)).extensions).toBe(COPIES)

  // Another website of the direct profile opens: the extensions come back, with the same storage.
  const view = await visit('direct')
  expect(await waitFor(async () => (await inSession(DIRECT)).extensions === COPIES, 20_000)).toBe(true)
  expect(await waitFor(() => Date.now() - lastHeard() < 1_000, 20_000), 'the copy asks again').toBe(true)
  expect(await waitFor(async () => await flag(view, '__adBlocked'), 60_000), 'and blocks again').toBe(true)
}, 4 * QA_TEST_TIMEOUT_MS)

/** Sends the tab in front to a page of the extension and returns at once: the page that asks is unloaded with its extension, so it can never answer. */
const SHOW_EXTENSION_PAGE = `(() => { chrome.tabs.query({ active: true }).then(([tab]) => chrome.tabs.update(tab.id, { url: chrome.runtime.getURL('config.js') })); return true })()`

/**
 * Runs `code` in the page of the beacon extension that session `partition` holds, once that page's script has run. A profile's copies
 * load when a website opens in it and the website opens as soon as they are loaded, so the background page of a copy can still be
 * coming up (slowest on a macOS runner) when the website is on screen.
 */
const inBeacon = async (partition: string, code: string): Promise<unknown> => {
  expect(await copyIn(partition, 20_000), `the beacon extension's background page is up in ${partition}`).not.toBe('')
  return await app.evaluate(async ({ session, webContents }, [name, id, run]) => {
    const target = session.fromPartition(name as string)
    const page = webContents.getAllWebContents().find((wc) => !wc.isDestroyed() && wc.session === target && wc.getType() === 'backgroundPage' && wc.getURL().startsWith(`chrome-extension://${id as string}/`))
    if (page === undefined) throw new Error(`no beacon page in ${name as string}`)
    return await page.executeJavaScript(run as string)
  }, [partition, beaconId, code] as const)
}

it('[app:extensions-run-in-the-profiles] the tunnel profile holds no extension, background page or worker while no website of it is open, and gets them back with the next', async () => {
  await visit('tunnelled')
  expect(await waitFor(async () => (await inSession(TUNNEL)).extensions === COPIES, 20_000), 'a tunnel website brings the extensions').toBe(true)
  const tunnelCopy = await copyIn(TUNNEL)
  expect(tunnelCopy).toMatch(/^[a-z0-9]+$/)
  expect(tunnelCopy, 'the tunnel profile\'s copy is not the default session\'s').not.toBe(await copyIn(undefined))
  expect(await waitFor(() => Date.now() - (beacons.get(tunnelCopy) ?? 0) < 1_000), 'the tunnel profile\'s copy is asking while its website is open').toBe(true)
  expect(await waitFor(async () => (await inSession(TUNNEL)).workers > 0, 20_000), 'the third extension\'s service worker runs').toBe(true)

  // The tab shows a page of an extension: no website of the tunnel profile is open.
  await inBeacon(TUNNEL, SHOW_EXTENSION_PAGE)
  expect(await waitFor(async () => {
    const held = await inSession(TUNNEL)
    return held.extensions === 0 && held.backgrounds === 0 && held.workers === 0
  }, 20_000), 'a tab showing an extension keeps nothing running in the tunnel profile').toBe(true)

  // A website of another session: the tunnel profile stays empty, and its copy goes quiet.
  await visit('plain')
  const gone = async (): Promise<boolean> => { const held = await inSession(TUNNEL); return held.extensions === 0 && held.backgrounds === 0 && held.workers === 0 }
  expect(await waitFor(gone, 20_000), 'the last website closing takes everything away').toBe(true)
  const silentSince = Date.now()
  await delay(3_000)
  expect(await gone(), 'and nothing comes back').toBe(true)
  expect((beacons.get(tunnelCopy) ?? 0) < silentSince, 'the tunnel profile\'s copy made no request after it was taken away').toBe(true)
  expect((await inSession(undefined)).extensions).toBe(COPIES)

  // The next website of the tunnel profile brings them back, with the same storage, and the blocking listener holds again.
  const view = await visit('tunnelled')
  expect(await waitFor(async () => (await inSession(TUNNEL)).extensions === COPIES, 20_000)).toBe(true)
  expect(await copyIn(TUNNEL), 'the settings survived the unload').toBe(tunnelCopy)
  expect(await waitFor(() => Date.now() - (beacons.get(tunnelCopy) ?? 0) < 1_000, 20_000), 'the copy asks again').toBe(true)
  expect(await waitFor(async () => await flag(view, '__adBlocked'), 60_000), 'and blocks again').toBe(true)
}, 4 * QA_TEST_TIMEOUT_MS)

it('[app:extensions-run-in-the-profiles] a declarativeNetRequest rule an extension adds at run time in a profile blocks a request from a page of that profile', async () => {
  for (const [name, session, id] of [['tunnelled', TUNNEL, 901], ['direct', DIRECT, 902]] as const) {
    const view = await visit(name)
    expect(await sessionNameOf(url(name))).toBe(session)
    const path = `/dyn-ads-${name}/`
    await inBeacon(session, `chrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ id: ${String(id)}, priority: 1, action: { type: 'block' }, condition: { urlFilter: '${path}', resourceTypes: ['script'] } }] })`)
    const held = await inBeacon(session, 'chrome.declarativeNetRequest.getDynamicRules()') as Array<{ id: number }>
    expect(held.some((rule) => rule.id === id), 'the profile\'s copy reads its rule back').toBe(true)
    const result = await view.evaluate(async (src) => await new Promise<string>((resolve) => {
      const script = document.createElement('script')
      script.src = src
      script.onerror = () => { resolve('blocked') }
      script.onload = () => { resolve('ran') }
      document.body.appendChild(script)
    }), `${path}x.js`)
    expect(result, `${name}: the run-time rule applies`).toBe('blocked')
    // A path no rule names still loads: the rule blocks what it names and nothing else.
    expect(await view.evaluate(async () => await new Promise<string>((resolve) => {
      const script = document.createElement('script')
      script.src = '/dyn-ads-other/x.js'
      script.onerror = () => { resolve('blocked') }
      script.onload = () => { resolve('ran') }
      document.body.appendChild(script)
    }))).toBe('ran')
  }
}, 4 * QA_TEST_TIMEOUT_MS)

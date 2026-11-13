// A session made while the browser runs carries no request until its first proxy setting is applied. A partition opened mid-run
// has its first setting slowed by a test seam, and a request made in it before the setting applies waits: a page on loopback is
// not asked for it, and, on Linux, where the environment names the computer's proxy, that proxy is not asked either until the
// setting names the bridge that carries it. A session made without the delay, and another session made while the first still waits, are not held.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-system-proxy-new-session-held.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { delay, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { bridgePort, launchWithoutDesktop, proxyEnvironment, startLoggingProxy, startPageSite } from './system-proxy-support.js'
import type { LoggingProxy } from './system-proxy-support.js'

const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 120_000
const TEST_TIMEOUT_MS = 60_000
/** How long a new session's first setting is slowed, and how long a request is watched inside that wait. */
const HELD_MS = 5_000
const INSIDE_THE_WAIT_MS = 2_000

interface Request {
  readonly startedAt: number
  /** Empty until the request ended; then what it came to. */
  settled: { readonly at: number, readonly outcome: string } | undefined
}

let proxy: LoggingProxy
let sites: Array<Awaited<ReturnType<typeof startPageSite>>> = []
let pageHits: string[]
let closePage: () => Promise<void>
let pageUrl: string
let app: ElectronApplication

beforeAll(async () => {
  pageHits = []
  const page = createServer((request, response) => { pageHits.push(request.url ?? ''); response.writeHead(200, { 'content-type': 'text/plain' }).end(`page ${request.url ?? ''}`) })
  await new Promise<void>((resolve) => { page.listen(0, '127.0.0.1', resolve) })
  pageUrl = `http://127.0.0.1:${String((page.address() as AddressInfo).port)}`
  closePage = async () => { await new Promise<void>((resolve) => { page.close(() => { resolve() }) }) }
  proxy = await startLoggingProxy()
  // The bridge that carries the environment's proxy asks it for a site by its name, so each site's page comes through a tunnel.
  for (const host of ['fast.test:8080', 'late.test:8080', 'other.test:8080']) {
    const site = await startPageSite(`${host} via the proxy`)
    sites.push(site)
    proxy.tunnelTo(host, site.port)
  }
  // A desktop Chromium reads no proxy settings of its own for, so on Linux it reads the environment's.
  app = await launchWithoutDesktop(async () => await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { XDG_CURRENT_DESKTOP: 'XFCE', ...proxyEnvironment(proxy.url) } }))
}, SETUP_TIMEOUT_MS)

afterAll(async () => {
  await closeElectronApp(app)
  await proxy.close()
  for (const site of sites) await site.close()
  await closePage()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * Opens `partition` with its first proxy setting slowed by `delayMs` (none for 0), loads `url` in a page of it at once, and returns a record that fills in
 * when the load ended. A page is what asks, since a request of main's own cannot sign in to the bridge that carries the environment's proxy.
 */
async function requestInNewSession (partition: string, url: string, delayMs: number): Promise<number> {
  return await app.evaluate(async ({ session, WebContentsView }, call) => {
    const sink = globalThis as { __orivonDevProxySetDelayMs?: number, __heldRequests?: Record<string, { startedAt: number, settled: { at: number, outcome: string } | undefined }> }
    sink.__heldRequests ??= {}
    sink.__orivonDevProxySetDelayMs = call.delayMs
    const target = session.fromPartition(call.partition)
    // The change of the new session's proxy begins in the next microtask and reads the delay then.
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    sink.__orivonDevProxySetDelayMs = 0
    const record: { startedAt: number, settled: { at: number, outcome: string } | undefined } = { startedAt: Date.now(), settled: undefined }
    sink.__heldRequests[call.partition] = record
    const contents = new WebContentsView({ webPreferences: { session: target } }).webContents
    let status = 0
    contents.on('did-navigate', (_event, _url, code) => { status = code })
    contents.once('did-fail-load', (_event, _code, description) => { record.settled ??= { at: Date.now(), outcome: description } })
    contents.once('did-finish-load', () => {
      contents.executeJavaScript('document.body.innerText').then((text: string) => { record.settled ??= { at: Date.now(), outcome: `status ${String(status)} ${text.trim()}` } },
        (error: unknown) => { record.settled ??= { at: Date.now(), outcome: String(error) } })
    })
    contents.loadURL(call.url).catch(() => {})
    return record.startedAt
  }, { partition, url, delayMs })
}

async function requestOf (partition: string): Promise<Request> {
  return await app.evaluate((_electron, name) => structuredClone((globalThis as { __heldRequests?: Record<string, unknown> }).__heldRequests?.[name]), partition) as Request
}

async function settled (partition: string): Promise<NonNullable<Request['settled']>> {
  let found: Request['settled']
  expect(await waitFor(async () => { found = (await requestOf(partition)).settled; return found !== undefined }, 30_000), `the request in ${partition} ended`).toBe(true)
  return found!
}

describe('a session opened while the browser runs, whose first proxy setting is slow', () => {
  it('does not ask a page on loopback for a request made before the setting applies, and does once it has', async () => {
    const path = '/held-loopback'
    const startedAt = await requestInNewSession('held-loopback', `${pageUrl}${path}`, HELD_MS)
    await delay(INSIDE_THE_WAIT_MS)
    expect(pageHits.filter((hit) => hit === path), 'the page was not asked inside the wait').toEqual([])
    expect((await requestOf('held-loopback')).settled, 'the request still waits').toBeUndefined()
    const outcome = await settled('held-loopback')
    expect(outcome.outcome).toBe(`status 200 page ${path}`)
    expect(outcome.at - startedAt, 'it went on once the setting was applied, not before').toBeGreaterThanOrEqual(HELD_MS - 500)
    expect(pageHits.filter((hit) => hit === path)).toEqual([path])
  }, TEST_TIMEOUT_MS)

  it('is the only session held: one made without the delay, and one made while the first waits, carry a request at once', async () => {
    const waiting = await requestInNewSession('held-neighbour', `${pageUrl}/held-neighbour`, HELD_MS)
    const fast = await requestInNewSession('fast-neighbour', `${pageUrl}/fast-neighbour`, 0)
    const quick = await settled('fast-neighbour')
    expect(quick.outcome).toBe('status 200 page /fast-neighbour')
    expect(quick.at - fast, 'not held').toBeLessThan(HELD_MS - 500)
    expect((await requestOf('held-neighbour')).settled, 'the neighbour still waits').toBeUndefined()
    expect((await settled('held-neighbour')).at - waiting).toBeGreaterThanOrEqual(HELD_MS - 500)
  }, TEST_TIMEOUT_MS)

  it.skipIf(!LINUX)('does not ask the computer\'s proxy for a request made before the setting applies, and has it asked by the bridge, as the setting says, once it has', async () => {
    const seen = (host: string): string[] => proxy.seen.filter((line) => line.includes(host))
    const startedAt = await requestInNewSession('held-proxy', 'http://late.test:8080/late', HELD_MS)
    await delay(INSIDE_THE_WAIT_MS)
    expect(seen('late.test'), 'the proxy was not asked inside the wait').toEqual([])
    expect((await requestOf('held-proxy')).settled).toBeUndefined()
    const outcome = await settled('held-proxy')
    expect(outcome.outcome).toContain('status 200')
    expect(outcome.outcome).toContain('late.test:8080 via the proxy')
    expect(outcome.at - startedAt).toBeGreaterThanOrEqual(HELD_MS - 500)
    expect(seen('late.test')).toEqual(['CONNECT late.test:8080'])
    const answer = await app.evaluate(async ({ session }) => await session.fromPartition('held-proxy').resolveProxy('http://late.test:8080/'))
    expect(answer, 'its setting names the bridge, which asked the computer\'s proxy').toBe(`PROXY 127.0.0.1:${String(await bridgePort(app))}`)
  }, TEST_TIMEOUT_MS)

  it.skipIf(!LINUX)('carries a request at once in a session whose setting is not slow, through the same proxy', async () => {
    const startedAt = await requestInNewSession('fast-proxy', 'http://fast.test:8080/fast', 0)
    const outcome = await settled('fast-proxy')
    expect(outcome.outcome).toContain('fast.test:8080 via the proxy')
    expect(outcome.at - startedAt).toBeLessThan(HELD_MS - 500)
    expect(proxy.seen.filter((line) => line.includes('fast.test'))).toEqual(['CONNECT fast.test:8080'])
  }, TEST_TIMEOUT_MS)

  it('refuses nothing and logs no refusal: every held request waited and went on', () => {
    expect(mainOutput(app).split('\n').filter((line) => line.includes('with no proxy setting yet'))).toEqual([])
  })
})

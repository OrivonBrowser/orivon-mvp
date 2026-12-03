// A session made while the browser runs carries no request until its first proxy setting is applied. A partition opened mid-run
// has its first setting slowed by a test seam, and a request made in it before the setting applies waits: a page on loopback is
// not asked for it, and, on Linux, where the environment names the computer's proxy, that proxy is not asked either until the
// setting names the bridge that carries it. A session made without the delay, and another session made while the first still waits, are not held.
// Each is run for a page and for a request of main's own (`Session.fetch`), which raises no `login` event and so reaches the bridge only once the
// session has been given its sign-in in advance: a request made once the setting is applied waits for that too, and the sign-in is given again when
// Chromium's network service restarts and forgets it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-system-proxy-new-session-held.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { networkServicePid, seamOf } from '../support/network-service-restart.js'
import { assertNoElectronSurvivors, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { delay, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { bridgePort, launchWithoutDesktop, proxyEnvironment, startLoggingProxy } from './system-proxy-support.js'
import type { LoggingProxy } from './system-proxy-support.js'

const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 120_000
const TEST_TIMEOUT_MS = 60_000
/** How long a new session's first setting is slowed, and how long a request is watched inside that wait. */
const HELD_MS = 5_000
const INSIDE_THE_WAIT_MS = 2_000
/** How long the priming of a session is slowed once its setting has been applied. */
const PRIMING_MS = 4_000

interface Request {
  readonly startedAt: number
  /** Empty until the request ended; then what it came to. */
  settled: { readonly at: number, readonly outcome: string } | undefined
}

const VIAS = ['page', 'fetch'] as const
type Via = typeof VIAS[number]

let proxy: LoggingProxy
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
  // A stock proxy tunnels only to 443, so a plain site reaches it only if the bridge sends it a plain request as Chromium does.
  proxy = await startLoggingProxy({ tunnelPorts: [443] })
  for (const host of VIAS.flatMap((via) => [`fast-${via}.test:8080`, `late-${via}.test:8080`]).concat(['primed.test:8080', 'primed-page.test:8080', 'restarted.test:8080'])) proxy.serve(host, `${host} via the proxy`)
  // A desktop Chromium reads no proxy settings of its own for, so on Linux it reads the environment's.
  app = await launchWithoutDesktop(async () => await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { XDG_CURRENT_DESKTOP: 'XFCE', ...proxyEnvironment(proxy.url) } }))
}, SETUP_TIMEOUT_MS)

afterAll(async () => {
  await closeElectronApp(app)
  await proxy.close()
  await closePage()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * Opens `partition` with its first proxy setting slowed by `setDelayMs` and the priming of the session slowed by `primingDelayMs` (none for 0), asks for `url` at once,
 * and returns when it did; a record fills in when the request ended. `via` says who asks: a page of the session, which signs in to the bridge itself, or main, whose
 * `Session.fetch` cannot.
 */
async function requestInNewSession (partition: string, url: string, via: Via, setDelayMs: number, primingDelayMs = 0): Promise<number> {
  return await app.evaluate(async ({ session, WebContentsView }, call) => {
    const sink = globalThis as { __orivonDevProxySetDelayMs?: number, __orivonDevBridgePrimingDelayMs?: number, __heldViews?: unknown[], __heldRequests?: Record<string, { startedAt: number, settled: { at: number, outcome: string } | undefined }> }
    sink.__heldRequests ??= {}
    sink.__orivonDevProxySetDelayMs = call.setDelayMs
    sink.__orivonDevBridgePrimingDelayMs = call.primingDelayMs
    const target = session.fromPartition(call.partition)
    // The change of the new session's proxy begins in the next microtask and reads both delays then.
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    sink.__orivonDevProxySetDelayMs = 0
    sink.__orivonDevBridgePrimingDelayMs = 0
    const record: { startedAt: number, settled: { at: number, outcome: string } | undefined } = { startedAt: Date.now(), settled: undefined }
    sink.__heldRequests[call.partition] = record
    if (call.via === 'fetch') {
      target.fetch(call.url).then(async (response) => { record.settled = { at: Date.now(), outcome: `status ${String(response.status)} ${(await response.text()).trim()}` } },
        (error: unknown) => { record.settled = { at: Date.now(), outcome: String(error) } })
      return record.startedAt
    }
    const view = new WebContentsView({ webPreferences: { session: target } })
    // Kept for the run: a view nothing refers to is collected, and its page is destroyed before it has loaded.
    sink.__heldViews ??= []
    sink.__heldViews.push(view)
    const contents = view.webContents
    let status = 0
    contents.on('did-navigate', (_event, _url, code) => { status = code })
    contents.once('did-fail-load', (_event, _code, description) => { record.settled ??= { at: Date.now(), outcome: description } })
    contents.once('did-finish-load', () => {
      contents.executeJavaScript('document.body.innerText').then((text: string) => { record.settled ??= { at: Date.now(), outcome: `status ${String(status)} ${text.trim()}` } },
        (error: unknown) => { record.settled ??= { at: Date.now(), outcome: String(error) } })
    })
    contents.loadURL(call.url).catch(() => {})
    return record.startedAt
  }, { partition, url, via, setDelayMs, primingDelayMs })
}

/** A request of main's own in a session that exists, to the end: what it came to. */
async function fetchIn (partition: string, url: string): Promise<string> {
  return await app.evaluate(async ({ session }, call) => {
    try {
      const response = await session.fromPartition(call.partition).fetch(call.url)
      return `status ${String(response.status)} ${(await response.text()).trim()}`
    } catch (error) {
      return String(error)
    }
  }, { partition, url })
}

async function requestOf (partition: string): Promise<Request> {
  return await app.evaluate((_electron, name) => structuredClone((globalThis as { __heldRequests?: Record<string, unknown> }).__heldRequests?.[name]), partition) as Request
}

async function settled (partition: string): Promise<NonNullable<Request['settled']>> {
  let found: Request['settled']
  expect(await waitFor(async () => { found = (await requestOf(partition)).settled; return found !== undefined }, 30_000), `the request in ${partition} ended`).toBe(true)
  return found!
}

describe.each(VIAS)('a session opened while the browser runs, whose first proxy setting is slow, asked through %s', (via) => {
  it('does not ask a page on loopback for a request made before the setting applies, and does once it has', async () => {
    const path = `/held-loopback-${via}`
    const partition = `held-loopback-${via}`
    const startedAt = await requestInNewSession(partition, `${pageUrl}${path}`, via, HELD_MS)
    await delay(INSIDE_THE_WAIT_MS)
    expect(pageHits.filter((hit) => hit === path), 'the page was not asked inside the wait').toEqual([])
    expect((await requestOf(partition)).settled, 'the request still waits').toBeUndefined()
    const outcome = await settled(partition)
    expect(outcome.outcome).toBe(`status 200 page ${path}`)
    expect(outcome.at - startedAt, 'it went on once the setting was applied, not before').toBeGreaterThanOrEqual(HELD_MS - 500)
    expect(pageHits.filter((hit) => hit === path)).toEqual([path])
  }, TEST_TIMEOUT_MS)

  it('is the only session held: one made without the delay, and one made while the first waits, carry a request at once', async () => {
    const waiting = await requestInNewSession(`held-neighbour-${via}`, `${pageUrl}/held-neighbour-${via}`, via, HELD_MS)
    const fast = await requestInNewSession(`fast-neighbour-${via}`, `${pageUrl}/fast-neighbour-${via}`, via, 0)
    const quick = await settled(`fast-neighbour-${via}`)
    expect(quick.outcome).toBe(`status 200 page /fast-neighbour-${via}`)
    expect(quick.at - fast, 'not held').toBeLessThan(HELD_MS - 500)
    expect((await requestOf(`held-neighbour-${via}`)).settled, 'the neighbour still waits').toBeUndefined()
    expect((await settled(`held-neighbour-${via}`)).at - waiting).toBeGreaterThanOrEqual(HELD_MS - 500)
  }, TEST_TIMEOUT_MS)

  it.skipIf(!LINUX)('does not ask the computer\'s proxy for a request made before the setting applies, and has it asked by the bridge, as the setting says, once it has', async () => {
    const seen = (host: string): string[] => proxy.seen.filter((line) => line.includes(host))
    const host = `late-${via}.test`
    const startedAt = await requestInNewSession(`held-proxy-${via}`, `http://${host}:8080/late`, via, HELD_MS)
    await delay(INSIDE_THE_WAIT_MS)
    expect(seen(host), 'the proxy was not asked inside the wait').toEqual([])
    expect((await requestOf(`held-proxy-${via}`)).settled).toBeUndefined()
    const outcome = await settled(`held-proxy-${via}`)
    expect(outcome.outcome).toContain('status 200')
    expect(outcome.outcome).toContain(`${host}:8080 via the proxy`)
    expect(outcome.at - startedAt).toBeGreaterThanOrEqual(HELD_MS - 500)
    expect(seen(host)).toEqual(['GET http://' + host + ':8080/late'])
    const answer = await app.evaluate(async ({ session }, partition) => await session.fromPartition(partition).resolveProxy('http://example.test:8080/'), `held-proxy-${via}`)
    expect(answer, 'its setting names the bridge, which asked the computer\'s proxy').toBe(`PROXY 127.0.0.1:${String(await bridgePort(app))}`)
  }, TEST_TIMEOUT_MS)

  it.skipIf(!LINUX)('carries a request at once in a session whose setting is not slow, through the same proxy', async () => {
    const host = `fast-${via}.test`
    const startedAt = await requestInNewSession(`fast-proxy-${via}`, `http://${host}:8080/fast`, via, 0)
    const outcome = await settled(`fast-proxy-${via}`)
    expect(outcome.outcome).toContain(`${host}:8080 via the proxy`)
    expect(outcome.at - startedAt).toBeLessThan(HELD_MS - 500)
    expect(proxy.seen.filter((line) => line.includes(host))).toEqual([`GET http://${host}:8080/fast`])
  }, TEST_TIMEOUT_MS)
})

describe.skipIf(!LINUX)('a session whose setting is applied and that has not been given the bridge\'s sign-in yet', () => {
  it('waits for it before a request of main\'s own goes to the bridge, and then goes through, never meeting the proxy\'s challenge', async () => {
    const startedAt = await requestInNewSession('primed-fetch', 'http://primed.test:8080/primed', 'fetch', 0, PRIMING_MS)
    await delay(INSIDE_THE_WAIT_MS)
    expect((await requestOf('primed-fetch')).settled, 'the request still waits for the sign-in').toBeUndefined()
    expect(proxy.seen.filter((line) => line.includes('primed.test')), 'the proxy was not asked before the sign-in was given').toEqual([])
    const outcome = await settled('primed-fetch')
    expect(outcome.outcome).toContain('status 200')
    expect(outcome.outcome).toContain('primed.test:8080 via the proxy')
    expect(outcome.at - startedAt, 'it went on once the sign-in was given, not before').toBeGreaterThanOrEqual(PRIMING_MS - 500)
    expect(proxy.seen.filter((line) => line.includes('primed.test'))).toEqual(['GET http://primed.test:8080/primed'])
  }, TEST_TIMEOUT_MS)

  it('lets a page through at once, which signs in to the bridge itself', async () => {
    const startedAt = await requestInNewSession('primed-page', 'http://primed-page.test:8080/primed-page', 'page', 0, PRIMING_MS)
    const outcome = await settled('primed-page')
    expect(outcome.outcome).toContain('status 200')
    expect(outcome.at - startedAt, 'a page does not wait for the priming').toBeLessThan(PRIMING_MS - 500)
  }, TEST_TIMEOUT_MS)
})

describe.skipIf(!LINUX)('Chromium\'s network service restarts and forgets the bridge\'s sign-in', () => {
  it('is given to the session again, so a request of main\'s own made after the restart goes through the bridge', async () => {
    expect(await fetchIn('fast-proxy-fetch', 'http://fast-fetch.test:8080/before')).toContain('status 200')
    const resent = (await seamOf(app)).resent
    const pid = await networkServicePid(app)
    expect(pid, 'the network service runs').toBeGreaterThan(0)
    process.kill(pid, 'SIGKILL')
    expect(await waitFor(async () => (await seamOf(app)).resent > resent, 30_000), 'the settings were sent again').toBe(true)
    const after = await fetchIn('fast-proxy-fetch', 'http://restarted.test:8080/after')
    expect(after).toContain('status 200')
    expect(after).toContain('restarted.test:8080 via the proxy')
    expect(proxy.seen.filter((line) => line.includes('restarted.test'))).toEqual(['GET http://restarted.test:8080/after'])
  }, TEST_TIMEOUT_MS)
})

describe('a session held while its setting is slow', () => {
  it('refuses nothing and logs no refusal: every held request waited and went on', () => {
    expect(mainOutput(app).split('\n').filter((line) => line.includes('with no proxy setting yet'))).toEqual([])
  })
})

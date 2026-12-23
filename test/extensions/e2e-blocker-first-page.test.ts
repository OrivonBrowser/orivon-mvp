// The blocker that comes with a new profile blocks from the very first page, on a profile that has never reached the
// lists' servers: the lists it ships with are enough. A server of this test's own stands for an advertising host and a
// tracker, so what got through is what that server was asked for.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'

const AD = 'ad.doubleclick.net'
const TRACKER = 'sb.scorecardresearch.com'
const TEST_TIMEOUT_MS = 90_000
// Longer than the limit a page's parts wait for the blocker.
const PAGE_PARTS_MS = 20_000
let server: Server
let port = 0
let asked: string[] = []

beforeAll(async () => {
  server = createServer((request, response) => {
    asked.push(`${request.headers.host?.split(':')[0] ?? ''}${request.url ?? ''}`)
    if (request.url !== '/') { response.setHeader('content-type', 'text/javascript'); response.end(''); return }
    response.setHeader('content-type', 'text/html')
    response.end(`<!doctype html><title>first</title><script src="http://${AD}:${String(port)}/pagead/ad.js"></script><script src="http://${TRACKER}:${String(port)}/beacon.js"></script><script src="http://plain.test:${String(port)}/plain.js"></script>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  assertNoElectronSurvivors()
})

/** Opens the page as soon as the window is there, and says which hosts its scripts reached. */
async function firstPage (profile: 'on' | 'off', waitMs = 0): Promise<string[]> {
  asked = []
  const names = ['page.test', 'plain.test', AD, TRACKER].map((name) => `MAP ${name} 127.0.0.1`).join(', ')
  const app: ElectronApplication = await launchElectron({
    appPath: '.',
    // Every other name is unknown, the lists' servers among them.
    args: [`--host-resolver-rules=${names}, MAP * ~NOTFOUND`],
    env: { ORIVON_DEFAULT_PROFILE: profile }
  })
  try {
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    await new Promise((done) => setTimeout(done, waitMs))
    await clickAddressBarRetrying(findChrome(app), `http://page.test:${String(port)}/`)
    expect(await waitFor(() => asked.includes('plain.test/plain.js'), PAGE_PARTS_MS)).toBe(true)
    await new Promise((done) => setTimeout(done, 1_000))
    return asked.map((request) => request.split('/')[0] ?? '').filter((host) => host === AD || host === TRACKER)
  } finally {
    await closeElectron(app)
  }
}

it('reaches both hosts without the blocker, so the page does ask for them', async () => {
  expect((await firstPage('off')).sort()).toEqual([AD, TRACKER])
}, TEST_TIMEOUT_MS)

// More than once: without the wait for the blocker some first pages got through and some did not.
it.each([1, 2, 3])('reaches neither on the first page of a new profile with the blocker, opened at once (%i)', async () => {
  expect(await firstPage('on')).toEqual([])
}, TEST_TIMEOUT_MS)

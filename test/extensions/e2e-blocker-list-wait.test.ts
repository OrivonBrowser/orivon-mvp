// The blocker's list updates wait for a first page to be whole, and go after the limit where there is none: with no page
// ever opened, and with a first page that never finishes. A server of this test's own stands for every list server.
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createServer as createTlsServer, type Server as TlsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'

const LIST_HOSTS = ['cdn.jsdelivr.net', 'curbengh.github.io', 'malware-filter.gitlab.io', 'malware-filter.pages.dev', 'pgl.yoyo.org', 'publicsuffix.org', 'ublockorigin.github.io', 'ublockorigin.pages.dev']
/** A host no shipped list knows, and every list this test serves blocks. */
const NEW_AD = 'listed-since.test'
/** Under the 25 s the fetches wait at most, by what the first fetch can be later than the launch. */
const HELD_MS = 24_000
const TEST_TIMEOUT_MS = 180_000
let dir = ''
let lists: TlsServer
let pages: Server
let spki = ''
let listAsks: number[] = []
let adAsks = 0

const portOf = (server: Server | TlsServer): number => (server.address() as AddressInfo).port
const listen = async (server: Server | TlsServer): Promise<void> => { await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)) }

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-lists-'))
  const tls = selfSigned(dir, LIST_HOSTS)
  spki = tls.spki
  lists = createTlsServer({ cert: tls.cert, key: tls.key }, (_request, response) => {
    listAsks.push(Date.now())
    response.setHeader('content-type', 'text/plain')
    response.setHeader('access-control-allow-origin', '*')
    response.end(`! Title: a newer list\n||${NEW_AD}^\n`)
  })
  pages = createServer((request, response) => {
    if (request.headers.host?.startsWith(NEW_AD) === true) { adAsks++; response.end(''); return }
    // Never answered, so the page that asks for it never finishes.
    if (request.url === '/never.png') return
    response.setHeader('content-type', 'text/html')
    response.end(request.url === '/never' ? '<!doctype html><title>never whole</title><img src="/never.png">' : `<!doctype html><title>later</title><script src="http://${NEW_AD}:${String(portOf(pages))}/ad.js"></script>`)
  })
  await listen(lists)
  await listen(pages)
})

afterAll(async () => {
  lists.closeAllConnections()
  pages.closeAllConnections()
  await new Promise((resolve) => lists.close(resolve))
  await new Promise((resolve) => pages.close(resolve))
  rmSync(dir, { recursive: true, force: true })
  assertNoElectronSurvivors()
})

async function launch (): Promise<{ app: ElectronApplication, started: number }> {
  listAsks = []
  const rules = [...LIST_HOSTS.map((host) => `MAP ${host} 127.0.0.1:${String(portOf(lists))}`), 'MAP page.test 127.0.0.1', `MAP ${NEW_AD} 127.0.0.1`, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1']
  const started = Date.now()
  const app = await launchElectron({
    appPath: '.',
    args: [`--host-resolver-rules=${rules.join(', ')}`, `--ignore-certificate-errors-spki-list=${spki}`],
    env: { ORIVON_DEFAULT_PROFILE: 'on' }
  })
  return { app, started }
}

it('updates the lists, after the wait, in a run where no page is ever opened', async () => {
  const { app, started } = await launch()
  try {
    expect(await waitFor(() => listAsks.length > 0, 60_000), 'a list server was asked').toBe(true)
    expect((listAsks[0] ?? 0) - started).toBeGreaterThan(HELD_MS)
    // What arrived is in use: a host only the newer lists name is blocked.
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    expect(await waitFor(async () => {
      const before = adAsks
      await clickAddressBarRetrying(findChrome(app), `http://page.test:${String(portOf(pages))}/?${String(Date.now())}`)
      await new Promise((done) => setTimeout(done, 3_000))
      return adAsks === before
    }, 90_000), 'the newer list blocks').toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('updates the lists, after the wait, while the first page never finishes', async () => {
  const { app, started } = await launch()
  try {
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    await clickAddressBarRetrying(findChrome(app), `http://page.test:${String(portOf(pages))}/never`)
    expect(await waitFor(() => listAsks.length > 0, 60_000), 'a list server was asked').toBe(true)
    expect((listAsks[0] ?? 0) - started).toBeGreaterThan(HELD_MS)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

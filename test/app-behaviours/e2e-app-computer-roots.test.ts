// A program that inspects HTTPS (an antivirus, a company's proxy) answers for every server with a certificate only this computer's own store vouches for. An app's `connectSecure` to a server of the
// internet believes that store, as a page's `fetch` does; the same kind of certificate on this computer itself is refused, so a grant opens no inner server that only the store vouches for.
// The store gets its two roots through SSL_CERT_FILE, where the runtime reads the system's list on Linux, and a stand-in answers for the server's real name.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-computer-roots.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:tls'
import type { Server } from 'node:tls'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { generateTlsFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import { waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

const NAME = 'inspected.example.com'

/** The page's own script, so its calls carry the page's frames: what `connectSecure` to a server told. */
const SCRIPT = `globalThis.reachE2e = async (host, port) => {
  try {
    const socket = await orivon.net.connectSecure({ host, port })
    const { value } = await socket.readable.getReader().read()
    return { ok: true, authorized: socket.authorized, text: new TextDecoder().decode(value) }
  } catch (error) { return { ok: false, code: error.code, platformCode: error.platformCode } }
}`

let dir: string
let servers: Server[]
let ports: number[]
let site: AppServer
let app: ElectronApplication
let view: Page

async function serve ({ leafCert, leafKey }: TlsFixture): Promise<Server> {
  const server = createServer({ cert: leafCert, key: leafKey }, (socket) => { socket.on('error', () => {}); socket.end('hello over tls') })
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return server
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-computer-roots-'))
  const fixtures = [generateTlsFixture(NAME), generateTlsFixture('localhost')]
  const store = join(dir, 'store.pem')
  writeFileSync(store, fixtures.map(({ caCert }) => caCert).join('\n'))
  servers = await Promise.all(fixtures.map(serve))
  ports = servers.map((server) => (server.address() as AddressInfo).port)
  site = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>computer roots</title><body><script src="/app.js"></script></body>' },
    '/app.js': { type: 'text/javascript', body: SCRIPT }
  })
  const launched = await launchShell({ env: { SSL_CERT_FILE: store, ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify({ [`${NAME}:443`]: ports[0] }) }, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] })
  app = launched.app
  const patterns = [`${NAME}:443`, `localhost:${String(ports[1])}`]
  await grantApp(app, site.origin, appManifest('computer-roots', { net: { https: { connect: patterns } } }), [{ capability: 'https.connect', patterns }])
  view = await visit(app, launched.chrome, `${site.origin}/`)
  await waitForPageGlobal(view, 'reachE2e')
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await site.close()
  for (const server of servers) server.close()
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const reach = async (host: string, port: number): Promise<unknown> => await view.evaluate(async ([name, at]) => await (globalThis as unknown as { reachE2e: (host: unknown, port: unknown) => Promise<unknown> }).reachE2e(name, at), [host, port])

it('[app:connect-secure-trusts-the-computers-roots] reaches a server of the internet whose certificate only this computer\'s store vouches for, and refuses such a server on this computer itself', async () => {
  expect(await reach(NAME, 443)).toEqual({ ok: true, authorized: true, text: 'hello over tls' })
  expect(await reach('localhost', ports[1] ?? 0)).toMatchObject({ ok: false, code: 'unreachable', platformCode: expect.stringMatching(/SELF_SIGNED|UNABLE_TO/) as unknown })
}, QA_TEST_TIMEOUT_MS)

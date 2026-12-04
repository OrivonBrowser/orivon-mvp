// A page's routed `fetch` keeps the connection it finished with for its next
// request to the same host, and the connection goes the moment the grant that
// allowed it is revoked.
//
// The probe server counts the connections it accepts and keeps the ones that
// are open. Forty requests one after the other must open one; taking the
// grant away must close it at once, with the page never asked to; and the
// page's next request then gets the answer an ungranted host gets.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { asPage, closeElectronApp, forwardOutput, killChild, navigateToFixture, runPhase, waitForTcpReady } from '../support/e2e-helpers.js'
import { clearFixtureAsPageScript, setFixtureAsPageScript, AS_PAGE_SCRIPT_URL } from './fixture-as-page.js'
import { HOST, STATIC_PORT } from '../apps/fixture/config.mjs'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import type { Grant, Manifest } from '../../src/contracts/index.js'

const FIXTURE_DIR = fileURLToPath(new URL('../apps/fixture/', import.meta.url)).replace(/[/\\]$/, '')
const FIXTURE_ORIGIN = `http://${HOST}:${STATIC_PORT}`
const FIXTURE_URL = `${FIXTURE_ORIGIN}/`
const AS_PAGE_SCRIPT_FULL_URL = `${FIXTURE_ORIGIN}/${AS_PAGE_SCRIPT_URL}`
/** A literal in the page scripts below too: a closed-over value does not survive their serialisation. */
const PROBE_PORT = 8913
const REQUESTS = 40
const TEST_TIMEOUT_MS = 120_000

let staticServer: ChildProcess
let probeServer: Server
const openSockets = new Set<Socket>()
let accepted = 0

beforeAll(async () => {
  staticServer = spawn(process.execPath, [join(FIXTURE_DIR, 'serve.mjs')], { stdio: 'pipe' })
  forwardOutput('fixture-server', staticServer)
  probeServer = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': 4 })
    res.end('pong')
  })
  probeServer.on('connection', (socket) => { accepted += 1; openSockets.add(socket); socket.on('close', () => openSockets.delete(socket)) })
  await Promise.all([
    new Promise<void>((resolve) => { probeServer.listen(PROBE_PORT, HOST, resolve) }),
    waitForTcpReady(HOST, STATIC_PORT, 10_000)
  ])
}, 15_000)

afterAll(async () => {
  for (const socket of openSockets) socket.destroy()
  await Promise.all([
    killChild(staticServer),
    new Promise<void>((resolve) => { probeServer.close(() => resolve()) })
  ])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:routed-fetch-keeps-connections-alive] forty requests to one granted host open one connection, and revoking the grant closes it at once', async () => {
  await runPhase('routed keep-alive', async (check) => {
    const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
    try {
      const grantPattern = `${HOST}:${PROBE_PORT}`
      const manifest: Manifest = {
        orivonApiVersion: 0,
        id: 'app.orivon.fixture.routed-keep-alive',
        name: 'Orivon Fixture (routed keep-alive)',
        version: '0.1.0',
        entry: 'index.html',
        capabilities: { net: { tcp: { connect: [grantPattern] } } }
      }
      const grantOutcome = await app.evaluate(async (_electron, request: DevGrantRequest) => {
        const hook = (globalThis as unknown as { __orivonDevGrant?: (r: DevGrantRequest) => Promise<Grant> }).__orivonDevGrant
        if (typeof hook !== 'function') return { installed: false as const }
        return { installed: true as const, grant: await hook(request) }
      }, { origin: FIXTURE_ORIGIN, manifest, capability: 'tcp.connect', patterns: [grantPattern] } satisfies DevGrantRequest)
      if (!grantOutcome.installed) throw new Error('dev-grant hook missing -- was this built via npm run test:e2e?')

      const view = await navigateToFixture(app, FIXTURE_URL, 'Orivon fixture app')

      const ask = async (count: number): Promise<{ ok: number, failure?: string }> => await asPage(view, setFixtureAsPageScript, AS_PAGE_SCRIPT_FULL_URL, async (times: number) => {
        let ok = 0
        try {
          for (let n = 0; n < times; n++) {
            const response = await fetch(`http://127.0.0.1:8913/ping?n=${n}`)
            if (await response.text() === 'pong') ok += 1
          }
          return { ok }
        } catch (error) {
          return { ok, failure: (error as Error).message }
        }
      }, count)

      const answered = await ask(REQUESTS)
      check(`${REQUESTS} requests one after the other were all answered`, answered.ok === REQUESTS, JSON.stringify(answered))
      check('they opened one connection', accepted === 1, `the server accepted ${accepted}`)
      check('and the server still holds it', openSockets.size === 1, `${openSockets.size} open`)

      await app.evaluate(async (_electron, request: { origin: string, grantId: string }) => {
        const hook = (globalThis as unknown as { __orivonDevRevoke?: (o: string, id: string) => Promise<void> }).__orivonDevRevoke
        if (typeof hook !== 'function') throw new Error('the dev-revoke hook is not installed in this build')
        await hook(request.origin, request.grantId)
      }, { origin: FIXTURE_ORIGIN, grantId: grantOutcome.grant.id })
      const deadline = Date.now() + 10_000
      while (openSockets.size > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
      check('revoking the grant closed the kept connection', openSockets.size === 0, `${openSockets.size} still open`)

      const after = await ask(1)
      check('a request after the revocation is not answered through the revoked grant', after.ok === 0 && after.failure !== undefined, JSON.stringify(after))
    } finally {
      await closeElectronApp(app)
      clearFixtureAsPageScript()
    }
  })
}, TEST_TIMEOUT_MS)

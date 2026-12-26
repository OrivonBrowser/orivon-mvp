// An app's third-party reach never looks up a name under a top-level domain that the person's own SOCKS5 proxy is found to resolve while the app is not routed through that proxy: Node's own resolver, which
// the reach dials with, would tell this computer's DNS what the person is about to open (ADR-0019 for a web context; docs/architecture/egress.md section Domains a proxy is found to resolve). A web context's
// session sets its own request listener, so the fence every other session has from the web-request owner never runs there; this proves the reach's own check. Node's resolver is wrapped in the main process
// for the run: it answers the two names below with loopback, as a resolver answering an unknown name would, and writes down every name it is asked for. A real TLS server stands behind each name, and its raw
// TCP accept, which comes before any handshake, says whether a dial was made. The domain is recorded for the proxy after the launch, as discovery will (the test build's seam, `test/support/found-domains-support.ts`).
//
// The app holds `web.context` for one origin and `https.connect` for exactly two hosts: an ordinary one, asked first, which shows the resolver and the servers are watched, and the found one, asked
// for as a fetch of the context. Neither the resolver nor the server of the found name is ever asked, the proxy is asked for nothing, and the page is answered as for a name no resolver holds.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-reach-found-domain.test.ts
import { createServer } from 'node:tls'
import type { Server } from 'node:tls'
import type { AddressInfo } from 'node:net'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { generateTlsFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { foundDomainsSeamReady, recordFoundDomain } from '../support/found-domains-support.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'

/** A name under the domain the proxy resolves, which exists nowhere but in the resolver wrapped below, and an ordinary one beside it. */
const FOUND_HOST = 'shop.tunnelled'
const ORDINARY_HOST = 'open.reach-found.test'
const CONTEXT_ORIGIN = 'https://context.reach-found.test'
const TEST_TIMEOUT_MS = 180_000

interface Standing { readonly server: Server, readonly port: number, readonly accepted: () => number }

/** A real TLS server on loopback: `connection` fires on the raw TCP accept, before and whatever the handshake that follows, so it is the signal for a dial that was made. */
async function standingServer (): Promise<Standing> {
  let accepted = 0
  const fixture = generateTlsFixture()
  const server = createServer({ key: fixture.leafKey, cert: fixture.leafCert })
  server.on('connection', () => { accepted += 1 })
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as AddressInfo).port, accepted: () => accepted }
}

let appServer: AppServer
let socks: Socks5Fixture
let ordinary: Standing
let behindFound: Standing
let app: ElectronApplication
let chrome: Page
let view: Page

beforeAll(async () => {
  ordinary = await standingServer()
  behindFound = await standingServer()
  socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true })
  const address = `127.0.0.1:${String(socks.port)}`
  appServer = await startAppServer()
  const launched = await launchShell({
    seedProfile: async (userDataDir) => {
      // The proxy is set, and no site uses it: the app below is not routed.
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.route.proxy': address } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  // Node's resolver answers both names with loopback and keeps a list of the names it was asked for. Every other name goes on to the real one.
  await app.evaluate((_electron, names: readonly string[]) => {
    const dns = process.mainModule?.require('node:dns') as typeof import('node:dns')
    const asked: string[] = []
    ;(globalThis as unknown as { __reachLookups: string[] }).__reachLookups = asked
    const real = dns.lookup
    dns.lookup = ((hostname: string, options: unknown, callback?: unknown) => {
      if (!names.includes(hostname)) return (real as (...args: unknown[]) => unknown)(hostname, options, callback)
      asked.push(hostname)
      const done = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void
      const wantsAll = typeof options === 'object' && options !== null && (options as { all?: boolean }).all === true
      if (wantsAll) done(null, [{ address: '127.0.0.1', family: 4 }])
      else done(null, '127.0.0.1', 4)
      return {}
    }) as unknown as typeof dns.lookup
  }, [FOUND_HOST, ORDINARY_HOST])
  expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
  expect(await recordFoundDomain(app, '.tunnelled', { kind: 'socks5', address }), 'the domain is recorded as found for the proxy').toMatchObject({ ok: true })
  const ordinaryPattern = `${ORDINARY_HOST}:${String(ordinary.port)}`
  const foundPattern = `${FOUND_HOST}:${String(behindFound.port)}`
  await grantApp(app, appServer.origin, appManifest('reach-found-domain', { web: { contexts: [CONTEXT_ORIGIN] }, net: { https: { connect: [ordinaryPattern, foundPattern] } } }), [
    { capability: 'web.context', patterns: [CONTEXT_ORIGIN] },
    { capability: 'https.connect', patterns: [ordinaryPattern, foundPattern] }
  ])
  view = await visit(app, chrome, `${appServer.origin}/`)
}, TEST_TIMEOUT_MS)

afterAll(async () => {
  await app?.close().catch(() => {})
  await socks?.close()
  await appServer?.close()
  for (const standing of [ordinary, behindFound]) await new Promise<void>((resolve) => { if (standing === undefined) resolve(); else standing.server.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 30_000)

interface Answers { readonly ordinary: string, readonly found: string }

it('[app:found-domain-never-looked-up-by-an-app-reach] a name under a domain found for the person\'s proxy, reached by an app that is not routed through it, is never looked up: the reach is refused as a name no resolver holds, whatever hosts the app is granted', async () => {
  // ---- (1) the app opens a context and asks, from it, for the ordinary host and then for the found one. Each answer is the text the app is given.
  const answers = await pageCall(appServer, view, async (contextOrigin: string, ordinaryUrl: string, foundUrl: string): Promise<Answers> => {
    interface Context { evaluate: (script: string) => Promise<unknown>, close: () => Promise<void> }
    const orivon = (window as unknown as { orivon: { web: { openContext: (origin: string) => Promise<Context> } } }).orivon
    const context = await orivon.web.openContext(contextOrigin)
    const read = async (url: string): Promise<string> => String(await context.evaluate(`fetch(${JSON.stringify(url)}).then((response) => response.text(), (error) => 'threw: ' + String(error && error.message))`))
    try {
      return { ordinary: await read(ordinaryUrl), found: await read(foundUrl) }
    } finally {
      await context.close()
    }
  }, CONTEXT_ORIGIN, `https://${ORDINARY_HOST}:${String(ordinary.port)}/`, `https://${FOUND_HOST}:${String(behindFound.port)}/`)

  // The ordinary host was looked up and dialled, whatever came of its handshake, which shows the resolver and the servers are watched.
  const lookups = async (): Promise<string[]> => await app.evaluate(() => (globalThis as unknown as { __reachLookups: string[] }).__reachLookups.slice())
  expect(await lookups(), 'the ordinary name was looked up by the reach').toContain(ORDINARY_HOST)
  expect(ordinary.accepted(), 'the ordinary name was dialled').toBeGreaterThan(0)
  expect(answers.ordinary, 'the ordinary host was reached, and failed for another reason').not.toContain('ENOTFOUND')

  // ---- (2) the found name was refused as a name no resolver holds is, and not looked up. A refusal is an absence: both asks have ended, so it is read once, after a settle.
  expect(answers.found, 'the app was told the name does not resolve').toBe('Orivon: reaching the granted host failed: the network operation failed (ENOTFOUND)')
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(await lookups(), 'the found name was looked up').not.toContain(FOUND_HOST)
  expect(behindFound.accepted(), 'the found name was dialled').toBe(0)
  expect(socks.requests, 'the proxy was asked for a name by an app that is not on it').toEqual([])
}, TEST_TIMEOUT_MS)

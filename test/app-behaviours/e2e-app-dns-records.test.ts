// A page reads the DNS records of a name it is granted: MX, TXT and the SRV of a service in front of the host, from a
// DNS server on this computer standing in for the system's. A name outside the grant is refused and never asked, and
// a signal the page already fired rejects the call.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-dns-records.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startDnsServer, u16, wire } from '../../src/broker/dns/tests/dns-server.test-helpers.js'
import type { DnsFixture } from '../../src/broker/dns/tests/dns-server.test-helpers.js'
import type { Orivon } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'

const DOMAIN = 'records-fixture.net'
const PATTERNS = [`${DOMAIN}:25`]
const TEXT = 'v=spf1 -all'

/** An HTTPS record with priority 1, the root as target and one `ipv4hint`. */
const HINTED = (address: number[]): { type: number, data: number[] } => ({ type: 65, data: [...u16(1), 0, ...u16(4), ...u16(4), ...address] })

let app: ElectronApplication
let view: Page
let server: AppServer
let dns: DnsFixture

beforeAll(async () => {
  dns = await startDnsServer((name, type) => {
    if (type === 15) return { records: [{ type: 15, data: [...u16(10), ...wire(`mx.${DOMAIN}`)] }] }
    if (type === 16) return { records: [{ type: 16, data: [TEXT.length, ...Buffer.from(TEXT)] }] }
    if (type === 33 && name === `_xmpp-server._tcp.${DOMAIN}`) return { records: [{ type: 33, data: [...u16(5), ...u16(0), ...u16(5269), ...wire(`xmpp.${DOMAIN}`)] }] }
    if (type === 2) return { records: [{ type: 5, data: wire('nas.internal') }] }
    if (type === 65) return { records: [HINTED([10, 0, 0, 5]), HINTED([93, 184, 216, 34])] }
    return { rcode: 3 }
  })
  const launched = await launchShell({ env: { ORIVON_TEST_DNS_SERVERS: dns.server } })
  app = launched.app
  server = await startAppServer()
  await grantApp(app, server.origin, appManifest('dns-records', { net: { tcp: { connect: PATTERNS } } }), [{ capability: 'tcp.connect', patterns: PATTERNS }])
  view = await visit(app, launched.chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await server.close()
  await dns.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's call, as what came back: the records with their data as plain numbers, or the error's code. */
async function ask (hostname: string, type: string, abort = false): Promise<unknown> {
  return await pageCall(server, view, async (name: string, wanted: string, aborted: boolean) => {
    const net = (window as unknown as { orivon: Orivon }).orivon.net
    const stop = new AbortController()
    if (aborted) stop.abort()
    try {
      const records = await net.resolve({ hostname: name, type: wanted as 'MX', signal: stop.signal })
      return records.map((record) => ({ name: record.name, type: record.type, ttl: record.ttl, bytes: record.data instanceof Uint8Array, data: Array.from(record.data) }))
    } catch (error) {
      const { code, platformCode } = error as { code: string, platformCode?: string }
      return { code, platformCode: platformCode ?? null }
    }
  }, hostname, type, abort)
}

it('[app:dns-records-of-a-granted-name] a page reads the MX, TXT and SRV records of a granted name, with the data as DNS carries it', async () => {
  const record = (name: string, type: number, data: number[]): unknown => ({ name, type, ttl: 300, bytes: true, data })
  expect(await ask(DOMAIN, 'MX')).toEqual([record(DOMAIN, 15, [0, 10, ...wire(`mx.${DOMAIN}`)])])
  expect(await ask(DOMAIN, 'TXT')).toEqual([record(DOMAIN, 16, [TEXT.length, ...Buffer.from(TEXT)])])
  expect(await ask(`_xmpp-server._tcp.${DOMAIN}`, 'SRV')).toEqual([record(`_xmpp-server._tcp.${DOMAIN}`, 33, [0, 5, 0, 0, 0x14, 0x95, ...wire(`xmpp.${DOMAIN}`)])])
  expect(await ask(DOMAIN, 'CAA')).toEqual({ code: 'unreachable', platformCode: 'ENOTFOUND' })
}, QA_TEST_TIMEOUT_MS)

it('[app:dns-records-only-of-granted-names] a name the grant does not cover is refused and never asked, and an aborted call is closed', async () => {
  const before = dns.asked.length
  expect(await ask('other-fixture.net', 'MX')).toEqual({ code: 'denied', platformCode: null })
  expect(await ask(`mail.${DOMAIN}`, 'MX')).toEqual({ code: 'denied', platformCode: null })
  expect(await ask(DOMAIN, 'MX', true)).toEqual({ code: 'closed', platformCode: null })
  expect(dns.asked.slice(before)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:dns-answer-held-to-the-question] an alias into a local name is answered as a missing name, and a private address hint is left out', async () => {
  expect(await ask(DOMAIN, 'NS')).toEqual({ code: 'unreachable', platformCode: 'ENOTFOUND' })
  expect(await ask(DOMAIN, 'HTTPS')).toEqual([{ name: DOMAIN, type: 65, ttl: 300, bytes: true, data: HINTED([93, 184, 216, 34]).data }])
}, QA_TEST_TIMEOUT_MS)

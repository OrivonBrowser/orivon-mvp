// A bundled Node program's `dns.resolveMx`, `resolveTxt`, `resolveSrv` and `reverse` with no server set, through the
// shim, the preload and the broker to a DNS server on this computer standing in for the system's. A name the
// manifest's network grant does not cover is `EACCES` and never asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-dns-records.test.ts
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startDnsServer, wire, u16 } from '../../src/broker/dns/tests/dns-server.test-helpers.js'
import type { DnsFixture } from '../../src/broker/dns/tests/dns-server.test-helpers.js'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'

const DOMAIN = 'records-fixture.net'
const PUBLIC = '93.184.216.34'
const PAGE = '<!doctype html><title>node dns</title><body><script src="/app.js"></script></body>'

let app: ElectronApplication
let chrome: Page
let dns: DnsFixture
let script = ''
const servers: AppServer[] = []

beforeAll(async () => {
  dns = await startDnsServer((name, type) => {
    if (type === 15 && name === DOMAIN) return { records: [{ type: 15, data: [...u16(10), ...wire(`mx.${DOMAIN}`)] }] }
    if (type === 16 && name === DOMAIN) return { records: [{ type: 16, data: [3, ...Buffer.from('v=1'), 2, ...Buffer.from('ab')] }] }
    if (type === 33 && name === `_xmpp._tcp.${DOMAIN}`) return { records: [{ type: 33, data: [...u16(5), ...u16(7), ...u16(5222), ...wire(`xmpp.${DOMAIN}`)] }] }
    if (type === 12 && name === '34.216.184.93.in-addr.arpa') return { records: [{ type: 12, data: wire(`host.${DOMAIN}`) }] }
    return { rcode: 3 }
  })
  script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('./node-dns-records-entry.ts', import.meta.url))))
  const launched = await launchShell({ env: { ORIVON_TEST_DNS_SERVERS: dns.server } })
  app = launched.app
  chrome = launched.chrome
}, 180_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await dns.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** An app granted `patterns`, showing the bundle. */
async function open (id: string, patterns: readonly string[]): Promise<Page> {
  const server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: PAGE }, '/app.js': { type: 'text/javascript', body: script } })
  servers.push(server)
  await grantApp(app, server.origin, appManifest(id, { net: { tcp: { connect: [...patterns] } } }), [{ capability: 'tcp.connect', patterns }])
  const view = await visit(app, chrome, `${server.origin}/`)
  await view.waitForFunction(() => (window as unknown as { probe?: unknown }).probe !== undefined)
  return view
}

const probe = async (view: Page, name: 'ask' | 'servers' | 'callback', ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { probe: Record<string, (...a: unknown[]) => unknown> }).probe[call as string]!(...(values as unknown[])), [name, args] as const)

it('[app:node-dns-records-with-no-server] resolveMx, resolveTxt, resolveSrv and reverse answer in Node\'s shapes with no server set', async () => {
  const view = await open('node-dns-all', ['*:25'])
  expect(await probe(view, 'ask', 'resolveMx', DOMAIN)).toEqual([{ exchange: `mx.${DOMAIN}`, priority: 10, type: 'MX' }])
  expect(await probe(view, 'callback', DOMAIN)).toEqual([{ exchange: `mx.${DOMAIN}`, priority: 10, type: 'MX' }])
  expect(await probe(view, 'ask', 'resolveTxt', DOMAIN)).toEqual([['v=1', 'ab']])
  expect(await probe(view, 'ask', 'resolveSrv', `_xmpp._tcp.${DOMAIN}`)).toEqual([{ name: `xmpp.${DOMAIN}`, port: 5222, priority: 5, weight: 7, type: 'SRV' }])
  expect(await probe(view, 'ask', 'reverse', PUBLIC)).toEqual([`host.${DOMAIN}`])
  expect(await probe(view, 'ask', 'resolveMx', `missing.${DOMAIN}`)).toEqual({ code: 'ENOTFOUND', syscall: 'queryMx', hostname: `missing.${DOMAIN}` })
}, QA_TEST_TIMEOUT_MS)

it('[app:node-dns-records-outside-the-grant] a name the grant does not cover, and the name of an address without a "*" pattern, are EACCES and never asked', async () => {
  const view = await open('node-dns-one', [`${DOMAIN}:25`])
  expect(await probe(view, 'ask', 'resolveMx', DOMAIN)).toEqual([{ exchange: `mx.${DOMAIN}`, priority: 10, type: 'MX' }])
  const before = dns.asked.length
  expect(await probe(view, 'ask', 'resolveMx', 'other-fixture.net')).toEqual({ code: 'EACCES', syscall: 'queryMx', hostname: 'other-fixture.net' })
  expect(await probe(view, 'ask', 'resolveTxt', `mail.${DOMAIN}`)).toEqual({ code: 'EACCES', syscall: 'queryTxt', hostname: `mail.${DOMAIN}` })
  expect(await probe(view, 'ask', 'resolveSrv', '_xmpp._tcp.other-fixture.net')).toEqual({ code: 'EACCES', syscall: 'querySrv', hostname: '_xmpp._tcp.other-fixture.net' })
  expect((await probe(view, 'ask', 'reverse', PUBLIC) as { code: string }).code).toBe('EACCES')
  expect(dns.asked.slice(before)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

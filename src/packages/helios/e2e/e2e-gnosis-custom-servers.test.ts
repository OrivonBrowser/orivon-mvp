// The person chooses their own Gnosis Chain servers in Settings > Web3, and the light client asks them in place of Orivon's: the choice shows the
// two lists, a bad address is refused in the row with the validator's words, the addresses the person adds are saved, and a read of the chain by
// a page makes the client ask the fixtures at the paths that hold a key, never one of Orivon's Gnosis servers (their names are all pointed at a
// listener that counts the connections made to it). The key shows nowhere (the list, the log, a bug report's preview), the state row says which
// servers failed and that Orivon's are not asked instead, the report carries the choice and how many servers, and choosing Orivon's servers again
// asks Orivon's and not the fixtures. The Ethereum choice is left alone throughout.
//
// The client itself is the build the manifest pins (resources/gnosis-light-client, put there by `node scripts/build/fetch-local-nodes.mjs`, or the folder
// ORIVON_GNOSIS_LIGHT_CLIENT_DIR names). A run without it still checks the rows, the refusal, the saved settings and the state row's words
// about the missing files, and that nothing is asked of any server; the requests the client makes need the build.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-gnosis-custom-servers.test.ts
import { createServer as createHttpServer } from 'node:http'
import type { Server as HttpServer, ServerResponse } from 'node:http'
import { createServer } from 'node:net'
import type { Server } from 'node:net'
import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, mainOutput, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { GNOSIS_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import manifest from '../../../../resources/gnosis-light-client/gnosis-light-client.json'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { openSite } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

const KEY = 'FAKE-KEY-0123456789abcdef'
const MASK = '••••'
const CODE = 'GNOSIS_NET_0_1'
/** Ports other tests and the ports checkout's server hold on this machine. */
const HELD_PORTS = new Set([8875, 8876, 8885])
const REFUSED_SCHEME = 'An address starts with https://, or http:// for a computer of yours.'
const REFUSED_QUERY = 'A beacon server\'s address cannot hold a ? part, because the light client adds its own paths after it.'

/** The folder the client's files are in, and whether it holds the files this build pins (sizes only: the browser checks the hashes). */
const BUILD_DIR = process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] ?? join(process.cwd(), 'resources', 'gnosis-light-client')
const hasBuild = manifest.files.every((file) => { try { return statSync(join(BUILD_DIR, file.name)).size === file.bytes } catch { return false } })

interface Fixture { readonly server: HttpServer, readonly port: number, readonly address: string, readonly paths: string[], readonly methods: string[] }

/** A loopback server on a port nothing else holds, answering through `answer` and recording each request's path and JSON-RPC method (empty when its body has none). */
async function startFixture (route: string, answer: (method: string, id: unknown, response: ServerResponse) => void): Promise<Fixture> {
  const paths: string[] = []
  const methods: string[] = []
  for (let attempt = 0; attempt < 10; attempt++) {
    const server = createHttpServer((request, response) => {
      paths.push(request.url ?? '')
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      request.on('end', () => {
        let call: { id?: unknown, method?: unknown } = {}
        try { call = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof call } catch { /* a body that is not JSON is answered below */ }
        const method = typeof call.method === 'string' ? call.method : ''
        methods.push(method)
        answer(method, call.id ?? 1, response)
      })
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as { port: number }).port
    if (!HELD_PORTS.has(port)) return { server, port, address: `http://127.0.0.1:${String(port)}${route}${KEY}`, paths, methods }
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
  throw new Error('no free loopback port outside the ones other servers hold')
}

/** A Gnosis Chain execution server that says it is chain 100 and answers every other call with 401. */
const startExecutionFixture = async (): Promise<Fixture> => await startFixture('/v3/', (method, id, response) => {
  if (method === 'eth_chainId') response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: '0x64' }))
  else response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
})

/** A beacon server that answers every request with 401, so it never gives the client a checkpoint. */
const startBeaconFixture = async (): Promise<Fixture> => await startFixture('/beacon/', (_method, _id, response) => {
  response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
})

/** A listener on loopback that counts each connection made to it and closes it at once: a name pointed at it is reached only by a request that was made. */
async function startCounter (): Promise<{ readonly server: Server, readonly port: number, readonly connections: string[] }> {
  const connections: string[] = []
  const server = createServer((socket) => { connections.push(socket.remoteAddress ?? ''); socket.destroy() })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as { port: number }).port, connections }
}

const hostsOf = (urls: readonly string[]): string[] => [...new Set(urls.map((url) => new URL(url).hostname))]

let app: ElectronApplication
let chrome: Page
let counter: Awaited<ReturnType<typeof startCounter>>
let execution: Fixture
let beacon: Fixture
const sites: AppServer[] = []

beforeAll(async () => {
  counter = await startCounter()
  execution = await startExecutionFixture()
  beacon = await startBeaconFixture()
  const names = hostsOf([...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis])
  const rules = `${names.map((name) => `MAP ${name} 127.0.0.1:${String(counter.port)}`).join(', ')}, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
  // The later `--host-resolver-rules` is the one in force: the names of Orivon's Gnosis servers lead to the counter, every other name to nowhere.
  // The launch names fixtures (the packets' provider answers), so it is a test build, whose Gnosis client asks no beacon server for a checkpoint unless a suite opts in: this one proves what is asked.
  const launched = await launchShell({ args: [`--host-resolver-rules=${rules}`], env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS: '1', ...(process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] === undefined ? {} : { ORIVON_GNOSIS_LIGHT_CLIENT_DIR: BUILD_DIR }) } })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(sites.map(async (site) => { await site.close() }))
  for (const server of [execution.server, beacon.server]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  await new Promise<void>((resolve) => { counter.server.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const row = (settings: Page, id: string): ReturnType<Page['locator']> => settings.locator(`#row-${id}`)

async function listed (settings: Page, id: string): Promise<string> {
  return ((await row(settings, id).locator('.host-list-item').allTextContents()).join(' '))
}

/** Types `address` into a list's field and presses Add. */
async function add (settings: Page, id: string, address: string): Promise<void> {
  await row(settings, id).locator('input.host-list-field').fill(address)
  await row(settings, id).locator('button', { hasText: 'Add' }).click()
}

async function savedSettings (): Promise<Record<string, unknown>> {
  const profile = profileDirOf(app)
  if (profile === undefined) return {}
  const file = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8').catch(() => '{}')) as { values?: Record<string, unknown> }
  return file.values ?? {}
}

async function logText (): Promise<string> {
  const profile = profileDirOf(app)
  return profile === undefined ? '' : await readFile(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').catch(() => '')
}

async function reportPreview (): Promise<string> {
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  let page: Page | undefined
  await waitFor(() => { page = app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed()); return page !== undefined })
  if (page === undefined) throw new Error('the report page did not open')
  await page.waitForSelector('#report-what')
  await page.fill('#report-what', 'Gnosis Chain does not follow my own servers')
  let preview = ''
  await waitFor(async () => { preview = (await page?.locator('#report-preview').textContent()) ?? ''; return preview.includes('web3.gnosisServers') }, 20_000)
  return preview
}

/**
 * Starts one read of the chain from a page that holds the code, opened in a tab of its own so that it is the tab in front (a page in a tab
 * behind another is not run), and says how the read stood after five seconds. The read starts the light client and waits for it to sync, which
 * it never does against a server that gives no checkpoint, so the page's call is left to end on its own.
 */
async function readChain (): Promise<string> {
  await runCommand(chrome, 'tab.new')
  const { site, view } = await openSite(app, chrome, `gnosis-servers-${String(sites.length)}`, [{ code: CODE, groups: ['read', 'broadcast'] }])
  sites.push(site)
  return await pageCall(site, view, async (code: string) => {
    type Handle = Record<string, () => Promise<unknown>>
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Handle | null> } }).orivon
    const handle = await orivon.use(code)
    if (handle === null) return 'the page was given no handle'
    const read = handle['blockNumber']
    if (read === undefined) return 'the handle has no blockNumber'
    const call = read().then((value) => `answered ${JSON.stringify(value)}`, (error: { code?: string, message?: string }) => `rejected ${error.code ?? ''} ${error.message ?? ''}`)
    return await Promise.race([call, new Promise<string>((resolve) => { setTimeout(() => { resolve('still waiting') }, 5000) })])
  }, CODE)
}

it(`the person's own Gnosis Chain servers are chosen in Settings and are the ones the light client asks (${hasBuild ? 'with the build' : 'no build in this run'})`, async () => {
  const masked = `127.0.0.1:${String(execution.port)}/${MASK}`
  const beaconMasked = `127.0.0.1:${String(beacon.port)}/${MASK}`

  // The choice is there from the start, with no list under it, and Ethereum's rows are not touched by it.
  const settings = await openSettings(app, chrome, '/web3')
  await settings.waitForSelector('#row-web3-gnosis-servers')
  expect(await row(settings, 'web3-gnosis-servers').locator('select option').allTextContents()).toEqual(["Orivon's servers", 'Your own servers'])
  expect(await row(settings, 'web3-gnosis-servers').locator('select').inputValue()).toBe('orivon')
  expect(await row(settings, 'web3-gnosis-rpcs').count(), 'the list shows while Orivon\'s servers are chosen').toBe(0)
  expect(await row(settings, 'web3-gnosis-beacon').count()).toBe(0)
  expect(await row(settings, 'web3-gnosis-servers').textContent()).toMatch(/still checked on this computer/)

  // Your own servers: both lists appear, Ethereum's do not.
  await row(settings, 'web3-gnosis-servers').locator('select').selectOption('custom')
  await settings.waitForSelector('#row-web3-gnosis-rpcs')
  await settings.waitForSelector('#row-web3-gnosis-beacon')
  expect(await row(settings, 'web3-eth-rpcs').count()).toBe(0)
  expect(await row(settings, 'web3-eth-beacon').count()).toBe(0)
  expect(await waitFor(async () => (await savedSettings())['web3.gnosisServers'] === 'custom')).toBe(true)

  // A bad address is refused in the row, in the validator's words, and nothing is saved.
  await add(settings, 'web3-gnosis-rpcs', 'ftp://gnosis.example/key')
  expect(await waitFor(async () => (await row(settings, 'web3-gnosis-rpcs').locator('.problem').textContent()) === REFUSED_SCHEME)).toBe(true)
  await add(settings, 'web3-gnosis-beacon', 'http://127.0.0.1:5052/beacon?key=1')
  expect(await waitFor(async () => (await row(settings, 'web3-gnosis-beacon').locator('.problem').textContent()) === REFUSED_QUERY)).toBe(true)
  expect(await listed(settings, 'web3-gnosis-rpcs')).toBe('')
  expect(await listed(settings, 'web3-gnosis-beacon')).toBe('')
  const refused = await savedSettings()
  expect(refused['web3.gnosisRpcs'] ?? '', 'a refused address was saved').toBe('')
  expect(refused['web3.gnosisBeacon'] ?? '').toBe('')

  // The fixtures' addresses are accepted, listed with their keys hidden, and saved.
  await add(settings, 'web3-gnosis-rpcs', execution.address)
  expect(await waitFor(async () => (await listed(settings, 'web3-gnosis-rpcs')).includes(masked), 15_000)).toBe(true)
  await add(settings, 'web3-gnosis-beacon', beacon.address)
  expect(await waitFor(async () => (await listed(settings, 'web3-gnosis-beacon')).includes(beaconMasked), 15_000)).toBe(true)
  expect((await row(settings, 'web3-gnosis-rpcs').textContent()) ?? '').not.toContain(KEY)
  expect((await row(settings, 'web3-gnosis-beacon').textContent()) ?? '').not.toContain(KEY)
  expect(await waitFor(async () => { const saved = await savedSettings(); return saved['web3.gnosisRpcs'] === execution.address && saved['web3.gnosisBeacon'] === beacon.address })).toBe(true)
  expect((await savedSettings())['web3.ethServers'], 'Ethereum\'s choice moved with Gnosis Chain\'s').not.toBe('custom')
  expect([execution.paths, beacon.paths], 'a server was asked before anything read the chain').toEqual([[], []])

  // A page reads the chain: with the build the client starts and asks the person's servers at the paths that hold the key, and fails closed.
  const reading = await readChain()
  const state = '#row-web3-gnosis-state .value'
  if (hasBuild) {
    const asked = await waitFor(() => execution.paths.length > 0 && beacon.paths.length > 0, 60_000)
    const said = (await settings.locator(state).textContent().catch(() => null)) ?? 'no state row'
    const lines = (await logText()).split('\n').filter((line) => /gnosis|verifier/i.test(line)).slice(-8).join('\n')
    expect(asked, `the read: ${reading}; the fixtures were asked ${JSON.stringify([execution.paths, beacon.paths])}; the state row says ${said}; the log says\n${lines}`).toBe(true)
    expect(execution.paths.every((path) => path === `/v3/${KEY}`) && execution.methods.includes('eth_chainId'), execution.paths.join(',')).toBe(true)
    expect(beacon.paths.every((path) => path.startsWith(`/beacon/${KEY}/eth/v1/beacon/`)), beacon.paths.join(',')).toBe(true)
    let shown = ''
    expect(await waitFor(async () => { shown = (await settings.locator(state).textContent()) ?? ''; return /^Failed: /.test(shown) && /Orivon's servers are not asked instead/.test(shown) }, 60_000), `the state row says ${shown}`).toBe(true)
    expect(shown).toMatch(/Check the servers you set in Settings > Web3, or choose Orivon's servers there\./)
    expect(shown).not.toContain(KEY)
    const lined = await waitFor(async () => (await logText()).includes(`Gnosis light client asks your own servers: http://${masked}`), 20_000)
    expect(lined, 'the main log says which servers the Gnosis client asks, masked').toBe(true)
    expect(await logText()).toContain(`beacon http://${beaconMasked}`)
  } else {
    // An absent folder reads "is missing"; one that holds the files of another pin reads "is not the one this build pins".
    let shown = ''
    expect(await waitFor(async () => { shown = (await settings.locator(state).textContent()) ?? ''; return /^Failed: .*file index\.js (is missing|is not the one this build pins)/.test(shown) }, 30_000), `the state row says ${shown}`).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect([execution.paths, beacon.paths], 'a server was asked with no client to ask it').toEqual([[], []])
    expect(await logText()).not.toContain('Gnosis light client asks your own servers')
  }
  expect(counter.connections, 'a connection reached the servers Orivon asks for Gnosis Chain').toEqual([])
  const log = await logText()
  expect(log, 'current.log holds a key').not.toContain(KEY)
  expect(mainOutput(app), 'the main process output holds a key').not.toContain(KEY)

  // A bug report says the choice and how many servers, never an address.
  const preview = await reportPreview()
  expect(preview).toContain('"web3.gnosisServers": "custom"')
  expect(preview.replace(/\s+/g, '')).toContain('"ownServers":{"ethereum":{"execution":0,"beacon":0},"gnosis":{"execution":1,"beacon":1}}')
  expect(preview).not.toContain('web3.gnosisRpcs')
  expect(preview).not.toContain('web3.gnosisBeacon')
  expect(preview).not.toContain(KEY)
  if (hasBuild) expect(preview, 'the report\'s log has the masked line about the servers').toContain('Gnosis light client asks your own servers')

  // Back to Orivon's servers: the host starts afresh, Orivon's are asked and the fixtures are not.
  await openSettings(app, chrome, '/web3')
  const before = [execution.paths.length, beacon.paths.length]
  await row(settings, 'web3-gnosis-servers').locator('select').selectOption('orivon')
  expect(await waitFor(async () => (await row(settings, 'web3-gnosis-rpcs').count()) === 0)).toBe(true)
  // The default is not written: the choice is Orivon's again when the saved one is gone.
  expect(await waitFor(async () => (await savedSettings())['web3.gnosisServers'] === undefined)).toBe(true)
  if (hasBuild) {
    await readChain()
    expect(await waitFor(() => counter.connections.length > 0, 60_000), 'Orivon\'s Gnosis servers were not asked after the choice went back').toBe(true)
  }
  await delay(ABSENCE_SETTLE_MS)
  expect([execution.paths.length, beacon.paths.length], 'the fixtures were asked after the choice went back').toEqual(before)
  expect((await savedSettings())['web3.gnosisRpcs'], 'the addresses stay saved while Orivon\'s servers are chosen').toBe(execution.address)
}, QA_TEST_TIMEOUT_MS * 4)

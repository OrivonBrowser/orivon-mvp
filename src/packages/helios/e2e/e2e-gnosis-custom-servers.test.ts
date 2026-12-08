// The person chooses their own Gnosis Chain servers on the Helios package's page (`orivon://integrations/GUI/orivon.helios`), and the light client asks them in place of Orivon's: the choice
// opens the two fields, a bad address is refused in the page's words and saves nothing, the addresses the person gives are saved and the page says what it asks with the keys hidden, and a
// read of the chain by a page makes the client ask the fixtures at the paths that hold a key, never one of Orivon's Gnosis servers (their names are all dialled, through the seam of the
// integrations' own sockets, at a listener that counts the connections made to it). The key shows nowhere (the page, the log, the process output, a bug report's preview), the read fails closed
// while the person's servers give no checkpoint, and choosing Orivon's servers again asks Orivon's and not the fixtures. The Ethereum choice is left alone throughout.
//
// The client itself is the build the manifest pins (resources/gnosis-light-client, put there by `node scripts/build/fetch-local-nodes.mjs`, or the folder ORIVON_GNOSIS_LIGHT_CLIENT_DIR names).
// A run without it still checks the form, the refusal, the saved choice and that nothing is asked of any server; the requests the client makes need the build.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-gnosis-custom-servers.test.ts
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
import { GNOSIS_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import manifest from '../../../../resources/gnosis-light-client/gnosis-light-client.json'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { openSite } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { openHeliosPage, savedChoice, shownWords } from './helios-page-support.js'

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
  // The integrations' sockets dial the declared name `host:443`; the seam makes each name of Orivon's Gnosis servers reach the counter, and a name no pattern names is refused before it is asked.
  // The person's servers are loopback addresses, which the seam leaves alone.
  const names = hostsOf([...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis])
  const standIn = Object.fromEntries(names.map((name) => [`${name}:443`, counter.port]))
  const launched = await launchShell({ args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify(standIn), ...(process.env['ORIVON_GNOSIS_LIGHT_CLIENT_DIR'] === undefined ? {} : { ORIVON_GNOSIS_LIGHT_CLIENT_DIR: BUILD_DIR }) } })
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
  await waitFor(async () => { preview = (await page?.locator('#report-preview').textContent()) ?? ''; return preview.length > 0 }, 20_000)
  return preview
}

/**
 * Starts one read of the chain from a page that holds the code, opened in a tab of its own so that it is the tab in front (a page in a tab behind another is not run), and says how the read
 * stood after five seconds. The read starts the light client, which fails to start against a server that gives no checkpoint, so the page's call is left to end on its own.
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

it(`the person's own Gnosis Chain servers are chosen on the Helios page and are the ones the light client asks (${hasBuild ? 'with the build' : 'no build in this run'})`, async () => {
  const masked = `http://127.0.0.1:${String(execution.port)}/${MASK}`
  const beaconMasked = `http://127.0.0.1:${String(beacon.port)}/${MASK}`

  // The choice is there from the start, with no field under it, and Ethereum's form is not touched by it.
  const page = await openHeliosPage(app, 'gnosis')
  expect(await page.locator('input[name="gnosis-choice"]').evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))).toEqual(['orivon', 'custom'])
  expect(await page.locator('input[name="gnosis-choice"][value="orivon"]').isChecked()).toBe(true)
  expect(await page.locator('#gnosis-own').isHidden(), 'the fields show while Orivon\'s servers are chosen').toBe(true)
  expect(await page.locator('#gnosis-saved').textContent()).toBe('')

  // Your own servers: both fields appear, Ethereum's do not.
  await page.locator('input[name="gnosis-choice"][value="custom"]').check()
  await page.waitForSelector('#gnosis-own', { state: 'visible' })
  expect(await page.locator('#ethereum-own').isHidden(), 'Gnosis Chain\'s choice opened Ethereum\'s fields').toBe(true)

  // A bad address is refused on the page, in the validator's words, and nothing is saved.
  await page.locator('#gnosis-rpcs').fill('ftp://gnosis.example/key')
  await page.locator('#gnosis-servers button[type="submit"]').click()
  expect(await waitFor(async () => (await page.locator('#gnosis-problem').textContent()) === REFUSED_SCHEME)).toBe(true)
  await page.locator('#gnosis-rpcs').fill('')
  await page.locator('#gnosis-beacon').fill('http://127.0.0.1:5052/beacon?key=1')
  await page.locator('#gnosis-servers button[type="submit"]').click()
  expect(await waitFor(async () => (await page.locator('#gnosis-problem').textContent()) === REFUSED_QUERY)).toBe(true)
  expect(await savedChoice(page, 'gnosis'), 'a refused address was saved').toBeNull()
  expect(await page.locator('#gnosis-saved').textContent()).toBe('')

  // The fixtures' addresses are accepted, the page says what it asks with the keys hidden, and the choice is saved whole.
  await page.locator('#gnosis-rpcs').fill(execution.address)
  await page.locator('#gnosis-beacon').fill(beacon.address)
  await page.locator('#gnosis-servers button[type="submit"]').click()
  let saved = ''
  expect(await waitFor(async () => { saved = (await page.locator('#gnosis-saved').textContent()) ?? ''; return saved === `Asking: ${masked}, ${beaconMasked}` }, 15_000), `the page says it asks: ${saved}`).toBe(true)
  expect(await shownWords(page), 'a key shows on the page').not.toContain(KEY)
  expect(await page.locator('#gnosis-problem').textContent()).toBe('')
  expect(JSON.parse(await savedChoice(page, 'gnosis') ?? 'null')).toEqual({ choice: 'custom', rpcs: execution.address, beacon: beacon.address, pending: [] })
  expect(await savedChoice(page, 'ethereum'), 'Ethereum\'s choice moved with Gnosis Chain\'s').toBeNull()
  expect([execution.paths, beacon.paths], 'a server was asked before anything read the chain').toEqual([[], []])

  // A page reads the chain: with the build the client starts and asks the person's servers at the paths that hold the key, and fails closed.
  const reading = await readChain()
  if (hasBuild) {
    const asked = await waitFor(() => execution.paths.length > 0 && beacon.paths.length > 0, 60_000)
    const lines = (await logText()).split('\n').filter((line) => /gnosis|helios/i.test(line)).slice(-8).join('\n')
    expect(asked, `the read: ${reading}; the fixtures were asked ${JSON.stringify([execution.paths, beacon.paths])}; the log says\n${lines}`).toBe(true)
    expect(execution.paths.every((path) => path === `/v3/${KEY}`) && execution.methods.includes('eth_chainId'), execution.paths.join(',')).toBe(true)
    expect(beacon.paths.every((path) => path.startsWith(`/beacon/${KEY}/eth/v1/beacon/`)), beacon.paths.join(',')).toBe(true)
    expect(reading, 'the read was answered although the servers give no checkpoint').not.toMatch(/^answered/)
  } else {
    await delay(ABSENCE_SETTLE_MS)
    expect([execution.paths, beacon.paths], 'a server was asked with no client to ask it').toEqual([[], []])
  }
  // Orivon's servers are not asked in place of the person's, whatever the person's servers answer.
  expect(counter.connections, 'a connection reached the servers Orivon asks for Gnosis Chain').toEqual([])
  const log = await logText()
  expect(log, 'current.log holds a key').not.toContain(KEY)
  expect(log, 'current.log holds an address of the servers').not.toContain(execution.address)
  expect(mainOutput(app), 'the main process output holds a key').not.toContain(KEY)

  // A bug report holds no address and no key.
  const preview = await reportPreview()
  expect(preview).not.toContain(KEY)
  expect(preview).not.toContain(execution.address)
  expect(preview).not.toContain(beacon.address)

  // Back to Orivon's servers: the client is started afresh, Orivon's are asked and the fixtures are not.
  const again = await openHeliosPage(app, 'gnosis')
  const before = [execution.paths.length, beacon.paths.length]
  await again.locator('input[name="gnosis-choice"][value="orivon"]').check()
  await again.locator('#gnosis-servers button[type="submit"]').click()
  expect(await waitFor(async () => ((await again.locator('#gnosis-saved').textContent()) ?? '') === '')).toBe(true)
  expect(await waitFor(async () => (JSON.parse(await savedChoice(again, 'gnosis') ?? 'null') as { choice?: string } | null)?.choice === 'orivon')).toBe(true)
  if (hasBuild) {
    await readChain()
    expect(await waitFor(() => counter.connections.length > 0, 60_000), 'Orivon\'s Gnosis servers were not asked after the choice went back').toBe(true)
  }
  await delay(ABSENCE_SETTLE_MS)
  expect([execution.paths.length, beacon.paths.length], 'the fixtures were asked after the choice went back').toEqual(before)
  // The addresses stay in the page's fields while Orivon's servers are chosen, so choosing the person's again needs no retyping.
  expect(JSON.parse(await savedChoice(again, 'gnosis') ?? 'null')).toMatchObject({ choice: 'orivon', rpcs: execution.address, beacon: beacon.address })
}, QA_TEST_TIMEOUT_MS * 4)

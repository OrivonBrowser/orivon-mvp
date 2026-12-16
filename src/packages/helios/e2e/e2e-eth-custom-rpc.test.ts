// The person names their own Ethereum server and beacon server on the Helios package's page (`orivon://integrations/GUI/orivon.helios`), and they are asked in place of Orivon's:
// the light client's first requests reach loopback fixtures at paths that hold a key, the key shows nowhere (the page's own saved line, the main log, the process output, a bug report's
// preview), a beacon server that will not give the bootstrap is not replaced by Orivon's, and choosing Orivon's servers again gives the client back, so the fixtures are asked nothing more.
// The report the person would send states Ethereum's servers as theirs (the kind, one execution server of their own, a beacon server of their own) and Gnosis Chain's apart, as not started.
// Hermetic: HERMETIC_RESOLVER makes every name Orivon's servers would be reached by unresolvable, so nothing leaves the machine; the fixtures are plain http at a loopback literal, which is the
// one reach the package's declaration allows for a server of the person's. The release's own checkpoint is taken to be a day old (the test build lends the page that age, `src/packages/helios/integration/test-seam.ts`), so the
// client starts from it and asks the person's beacon server for its bootstrap on whatever date the spec runs: a checkpoint past its age would be renewed from the beacon server first, which this fixture refuses. The failure's words live in `src/packages/helios/integration/tests/chain-source.test.ts` and `servers.test.ts`: the
// Networks card and Settings > Web3 that showed them are gone.
import { afterAll, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assertNoElectronSurvivors, launchElectron, mainOutput, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { readReportPreview } from '../../../../test/support/report-preview.js'
import { TEST_VALUE_NAME } from '../integration/test-seam.js'
import type { ElectronApplication, Page } from 'playwright'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const KEY = 'FAKE-KEY-0123456789abcdef'
const MASK = '••••'
/** Ports other tests and the ports checkout's server hold on this machine. */
const HELD_PORTS = new Set([8875, 8876, 8885])

interface Fixture { readonly server: Server, readonly port: number, readonly address: string, readonly paths: string[], readonly methods: string[] }

/**
 * A loopback server on a port nothing else holds, answering through `answer` and recording the path of each request and the
 * JSON-RPC method it asked (empty for a request with no such body). `route` is the path before the key in its address.
 */
async function startFixture (route: string, answer: (method: string, id: unknown, response: ServerResponse) => void): Promise<Fixture> {
  const paths: string[] = []
  const methods: string[] = []
  for (let attempt = 0; attempt < 10; attempt++) {
    const server = createServer((request, response) => {
      paths.push(request.url ?? '')
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      request.on('end', () => {
        let call: { id?: unknown, method?: unknown } = {}
        try { call = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof call } catch { /* an unreadable body is answered below */ }
        const method = typeof call.method === 'string' ? call.method : ''
        methods.push(method)
        answer(method, call.id ?? 1, response)
      })
    })
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as AddressInfo).port
    if (!HELD_PORTS.has(port)) return { server, port, address: `http://127.0.0.1:${String(port)}${route}${KEY}`, paths, methods }
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
  throw new Error('no free loopback port outside the ones other servers hold')
}

/** An Ethereum server that answers `eth_chainId` with mainnet and every other call with 401. */
const startExecutionFixture = async (): Promise<Fixture> => await startFixture('/v3/', (method, id, response) => {
  if (method === 'eth_chainId') response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: '0x1' }))
  else response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
})

/** A beacon server that answers every request with 401, so it never gives the light client its bootstrap. */
const startBeaconFixture = async (): Promise<Fixture> => await startFixture('/beacon/', (_method, _id, response) => {
  response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
})

/** Types a .eth name and opens it, which asks the name resolver package for it, and that package reads Ethereum through the Helios package. Typing alone only wakes the verifier host, which holds no light client. */
async function openEthAddress (app: ElectronApplication, name: string): Promise<void> {
  const chrome = findChrome(app)
  await chrome.click('#address')
  await chrome.fill('#address', name)
  await chrome.press('#address', 'Enter')
}

const HELIOS_PAGE_URL = 'https://helios.orivon.eth/about.html'

/** The package's own page, open and drawn: where the person chooses the servers. */
async function openHeliosPage (app: ElectronApplication): Promise<Page> {
  await openPackagePage(app, findChrome(app), 'orivon.helios')
  let drawn: Page | undefined
  await waitFor(() => { drawn = drawnPage(app, HELIOS_PAGE_URL); return drawn !== undefined }, 30_000)
  if (drawn === undefined) throw new Error('the Helios package page was not drawn')
  await drawn.waitForSelector('#ethereum-servers')
  return drawn
}

async function logText (app: ElectronApplication): Promise<string> {
  const profile = profileDirOf(app)
  if (profile === undefined) return ''
  return await readFile(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').catch(() => '')
}

/** What the Helios section of a report states of one chain's servers. */
interface ServersReported { readonly choice: string, readonly own: number, readonly beacon: number, readonly tried: number, readonly failed: number, readonly last: string }
interface HeliosReport { readonly description?: string, readonly diagnostics?: { readonly packages?: { readonly helios?: { readonly ethereumServers?: ServersReported, readonly gnosisServers?: ServersReported } } } }

/** The report page, opened anew from the chrome: a report is the browser as it stands when its page opens, so each look at it begins by closing the page that was open. */
async function openReportPage (app: ElectronApplication): Promise<Page> {
  const open = (): Page | undefined => app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed())
  for (let stale = open(); stale !== undefined; stale = open()) await stale.close()
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  await waitFor(() => open() !== undefined)
  const page = open()
  if (page === undefined) throw new Error('the report page did not open')
  await page.waitForSelector('#report-what')
  return page
}

/**
 * The report the person would send now and the text of its preview, looked at again until its Helios section says Ethereum's client has been started on some servers: the page tells its package
 * what changed at most once a second, so a report opened in the same moment as the start is made before the first word of it arrives.
 */
async function reportOfServers (app: ElectronApplication, what: string): Promise<{ started: boolean, text: string, ethereum: ServersReported | undefined, gnosis: ServersReported | undefined }> {
  let read: { text: string, report: HeliosReport | undefined } = { text: '', report: undefined }
  const started = await waitFor(async () => {
    const page = await openReportPage(app)
    await page.fill('#report-what', what)
    if (!await waitFor(async () => { read = await readReportPreview<HeliosReport>(page); return read.report?.description === what }, 15_000)) return false
    const choice = read.report?.diagnostics?.packages?.helios?.ethereumServers?.choice
    return choice !== undefined && choice !== 'unknown'
  }, 60_000)
  const helios = read.report?.diagnostics?.packages?.helios
  return { started, text: read.text, ethereum: helios?.ethereumServers, gnosis: helios?.gnosisServers }
}

it('asks the server the person named in place of Orivon\'s, hides its key everywhere, never falls back to Orivon\'s, and gives the client back on a choice of Orivon\'s', async () => {
  await runPhase('eth-custom-rpc', async (check) => {
    const fixture = await startExecutionFixture()
    const beacon = await startBeaconFixture()
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: JSON.stringify({ shippedCheckpointAgeDays: 1 }) }) } })
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      check('the fixtures are asked nothing before the person names them', fixture.paths.length === 0 && beacon.paths.length === 0)

      // The package's page: choose Your own servers, then give the fixtures' addresses.
      const page = await openHeliosPage(app)
      check('the fields for the addresses are hidden while Orivon\'s servers are chosen', await page.locator('#ethereum-own').isHidden())
      await page.locator('input[name="ethereum-choice"][value="custom"]').check()
      await page.waitForSelector('#ethereum-own', { state: 'visible' })
      await page.locator('#ethereum-rpcs').fill(fixture.address)
      await page.locator('#ethereum-beacon').fill(beacon.address)
      await page.locator('#ethereum-servers button[type="submit"]').click()
      const masked = `127.0.0.1:${String(fixture.port)}/${MASK}`
      const beaconMasked = `127.0.0.1:${String(beacon.port)}/${MASK}`
      let saved = ''
      const listed = await waitFor(async () => { saved = (await page.locator('#ethereum-saved').textContent()) ?? ''; return saved.includes(masked) && saved.includes(beaconMasked) }, 15_000)
      check(`the page says what it asks, masked, with no key (${saved})`, listed && !saved.includes(KEY))

      // Opening a .eth name makes the first call of the package's codes: the client starts on the person's server, whose chain id is asked on the key path.
      await openEthAddress(app, 'custom-rpc.eth')
      const asked = await waitFor(() => fixture.paths.length > 0 && beacon.paths.length > 0, 60_000)
      check(`the fixtures are asked on the paths that hold the key (${fixture.paths.join(',')} and ${beacon.paths.join(',')})`, asked && fixture.paths.every((path) => path === `/v3/${KEY}`) && fixture.methods.includes('eth_chainId') && beacon.paths.every((path) => path.startsWith(`/beacon/${KEY}/`)))
      check('the beacon fixture was asked for the bootstrap, which it refuses, and for nothing outside its path', beacon.paths.some((path) => path.startsWith(`/beacon/${KEY}/eth/v1/beacon/light_client/bootstrap/`)))

      // Nothing prints the key: not the log, the process output nor a bug report's preview, which holds neither address.
      const log = await logText(app)
      check('current.log holds no key and no address of the servers', !log.includes(KEY) && !log.includes(fixture.address) && !log.includes(beacon.address))
      check('the main process output holds no key', !mainOutput(app).includes(KEY))
      const { started: previewed, text: preview, ethereum, gnosis } = await reportOfServers(app, 'The light client does not start with my own server')
      check('the report preview holds no key and no address of the servers', previewed && !preview.includes(KEY) && !preview.includes(fixture.address) && !preview.includes(beacon.address) && !preview.includes(`127.0.0.1:${String(fixture.port)}`) && !preview.includes(`127.0.0.1:${String(beacon.port)}`))
      // The report states Ethereum's servers as the person's own (one execution server and a beacon server), in counts and closed words, and Gnosis Chain's apart from them: no client of it has started.
      check(`the report states Ethereum's servers as the person's own (${JSON.stringify(ethereum)})`, ethereum !== undefined && ethereum.choice === 'custom' && ethereum.own === 1 && ethereum.beacon === 1 && ethereum.failed <= ethereum.tried)
      check(`the report states Gnosis Chain's servers as not started, none of Ethereum's attempts counted there (${JSON.stringify(gnosis)})`, gnosis !== undefined && gnosis.choice === 'unknown' && gnosis.own === 0 && gnosis.beacon === 0 && gnosis.tried === 0 && gnosis.failed === 0 && gnosis.last === 'none')
      expect(ethereum, 'the section states Ethereum\'s servers as the person\'s own').toMatchObject({ choice: 'custom', own: 1, beacon: 1 })
      expect(gnosis, 'the section states Gnosis Chain\'s servers apart from Ethereum\'s').toEqual({ choice: 'unknown', own: 0, beacon: 0, tried: 0, failed: 0, last: 'none' })

      // Back to Orivon's servers on the package's page: the client is given back, and the fixtures are asked nothing more.
      const before = fixture.paths.length
      const beaconBefore = beacon.paths.length
      const again = await openHeliosPage(app)
      await again.locator('input[name="ethereum-choice"][value="orivon"]').check()
      await again.locator('#ethereum-servers button[type="submit"]').click()
      const cleared = await waitFor(async () => ((await again.locator('#ethereum-saved').textContent()) ?? '') === '', 15_000)
      check('the page no longer says it asks the person\'s servers', cleared)
      await openEthAddress(app, 'orivon-servers.eth')
      await delay(ABSENCE_SETTLE_MS)
      check(`the fixtures are asked nothing more (${String(fixture.paths.length)} and ${String(beacon.paths.length)} requests, ${String(before)} and ${String(beaconBefore)} before)`, fixture.paths.length === before && beacon.paths.length === beaconBefore)
      expect([listed, asked, previewed, cleared]).toEqual([true, true, true, true])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      await new Promise<void>((resolve) => { fixture.server.close(() => { resolve() }) })
      await new Promise<void>((resolve) => { beacon.server.close(() => { resolve() }) })
    }
  })
}, 240_000)

// A hosted pinning service is reached only at a public address. The pinning integration reaches an https service over the broker's sockets (`https.connect`), which judge the
// address a name answered as well as the name: a name that leads to this computer is refused before a byte is sent, so the token never arrives. The form is the IPFS package's own page,
// drawn in the node declaration's session, which calls the pinning code that declaration uses. The service here is a fixture
// behind a hosted name. In the first launch the run maps that name to loopback, as a name that leads to this computer does; in the second the test seam of the integration
// servers lets the name's connection through to the fixture, as a name that leads to a public server would be. A server on this computer, whose address the person typed, is reached
// only after the person answered the question about that one address.
//
// What it proves: Connect on the IPFS package's page sends no token to a name that leads to this computer, says the service could not be reached in words that name no address, and keeps
// nothing; a service that is let through is kept as ever, its token sealed and sent to it alone; a service on this computer is kept as ever once the person allowed its address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-hosted-road-pinning.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { FAILURE_WORDS } from '../pinning/pin-wire.js'
import { startFixturePinningService } from '../../../../test/apps/pinning-service/service.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { serverIdentity } from '../../../../test/support/integration-servers.js'
import { startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import type { ServerIdentity } from '../../../../test/support/integration-servers.js'
import { answerQuestion, questionGone, waitQuestion } from '../../../../test/support/question-support.js'
import { HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../gui/paths.js'
import { IPFS_PACKET } from '../listing.js'

/** The name the browser has for the hosted service, which the run maps to a fixture on loopback or lets through to it. */
const HOST = 'pins.fixture.test'
const UNREACHABLE_WORDS = FAILURE_WORDS.network
const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

let identity: ServerIdentity
let hosted: Awaited<ReturnType<typeof startFixturePinningService>>
let local: Awaited<ReturnType<typeof startFixturePinningService>>
/** The node the declaration that draws the package's page runs against: a test build leaves that declaration off unless a stand-in node is named. */
let node: Awaited<ReturnType<typeof startNamedGateway>>
let app: ElectronApplication | undefined
let chrome: Page

beforeAll(async () => {
  identity = serverIdentity([HOST])
  hosted = await startFixturePinningService({ tls: { cert: identity.cert, key: identity.key }, name: HOST })
  local = await startFixturePinningService()
  node = await startNamedGateway({})
}, 120_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await Promise.all([hosted?.close(), local?.close(), node?.close()])
  identity?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Ends the launch there is, and starts another with `env` and `args`. */
async function relaunch (env: Record<string, string>, args: string[] = []): Promise<void> {
  await app?.close().catch(() => {})
  const launched = await launchShell({ env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ORIVON_TEST_IPFS_NODE: node.url, ...env }, args })
  app = launched.app
  chrome = launched.chrome
}

/** The package's own page, drawn in the node declaration's session: its pinning section is the form, once the pinning integration has said what it keeps. */
async function openSection (): Promise<Page> {
  const running = app as ElectronApplication
  await openPackagePage(running, chrome, 'orivon.ipfs')
  expect(await waitFor(() => drawnPage(running, IPFS_GUI_URL) !== undefined, 60_000)).toBe(true)
  const page = drawnPage(running, IPFS_GUI_URL) as Page
  await page.waitForSelector('#pinning-form, #pinning-connected', { state: 'attached' })
  expect(await waitFor(async () => await page.locator('#pinning-connect').isVisible())).toBe(true)
  return page
}

const shown = async (page: Page, selector: string): Promise<boolean> => await page.locator(selector).isVisible()
const said = async (page: Page, selector: string): Promise<string> => (await page.locator(selector).textContent()) ?? ''

/** Types into the form and presses Connect. */
async function connect (page: Page, fields: { url: string, token: string }): Promise<void> {
  await page.fill('#pinning-url', fields.url)
  await page.fill('#pinning-gateway-url', '')
  await page.fill('#pinning-token', fields.token)
  await page.click('#pinning-connect')
}

const reads = (service: typeof hosted): string[] => service.requests.map((request) => `${request.method} ${request.path} ${String(request.authorized)}`)

it('[app:hosted-pinning-service-judged-by-address] a token is not sent to a hosted name that leads to this computer, and a service that is let through and one on this computer are kept as ever', async () => {
  // A name that leads to this computer: the dial is refused for the address the name answered, so nothing is sent and the token never arrives.
  const port = new URL(hosted.url).port
  await relaunch({}, [`--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`])
  let page = await openSection()
  await connect(page, { url: `https://${HOST}`, token: hosted.token })
  expect(await waitFor(async () => (await said(page, '#pinning-problem')) !== '')).toBe(true)
  expect(await said(page, '#pinning-problem')).toBe(UNREACHABLE_WORDS)
  expect(hosted.requests, 'nothing was sent to the name, and with it no token').toEqual([])
  expect(await shown(page, '#pinning-connected')).toBe(false)
  expect(await page.locator('body').innerText(), 'the page names no address').not.toMatch(new RegExp(`127\\.0\\.0\\.1|${port}`))
  expect(await questionGone(app as ElectronApplication), 'a name is not asked about: only an address typed on this computer is').toBe(true)
  page = await openSection()
  expect(await shown(page, '#pinning-connected'), 'nothing was kept').toBe(false)

  // A name whose connection is let through, as one that leads to a public server: the token reaches it, and only it.
  await relaunch(identity.env({ [`${HOST}:443`]: Number(port) }))
  page = await openSection()
  await connect(page, { url: `https://${HOST}`, token: hosted.token })
  expect(await waitFor(async () => await shown(page, '#pinning-connected'))).toBe(true)
  expect(await said(page, '#pinning-host')).toBe(`Connected to ${HOST}`)
  expect(reads(hosted)).toEqual(['GET /pins true'])
  for (const request of hosted.requests) expect(`${request.path}${request.query}${request.body}`).not.toContain(hosted.token)
  expect(await page.content(), 'the page holds no token').not.toContain(hosted.token)
  expect(await questionGone(app as ElectronApplication), 'a hosted name is not asked about').toBe(true)
  await page.click('#pinning-forget')
  expect(await waitFor(async () => await shown(page, '#pinning-form'))).toBe(true)

  // A service on this computer, whose address the person typed: the person is asked about that one address, and the service is reached once they allow it.
  local.requests.length = 0
  await connect(page, { url: local.url, token: local.token })
  await waitQuestion(app as ElectronApplication)
  expect(local.requests, 'nothing reached the service before the person answered').toEqual([])
  await answerQuestion(app as ElectronApplication, 'Allow')
  expect(await waitFor(async () => await shown(page, '#pinning-connected'))).toBe(true)
  expect(reads(local)).toEqual(['GET /pins true'])
  expect(hosted.requests.length, 'the hosted service was asked once in all').toBe(1)
}, QA_TEST_TIMEOUT_MS * 3)

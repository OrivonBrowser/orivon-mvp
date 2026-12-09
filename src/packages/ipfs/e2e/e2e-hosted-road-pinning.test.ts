// A hosted pinning service is reached only at a public address. The pinning integration reaches an https service over the broker's sockets (`https.connect`), which judge the
// address a name answered as well as the name: a name that leads to this computer is refused before a byte is sent, so the token never arrives. The service here is a fixture
// behind a hosted name. In the first launch the run maps that name to loopback, as a name that leads to this computer does; in the second the test seam of the integration
// servers lets the name's connection through to the fixture, as a name that leads to a public server would be. A server on this computer, whose address the person typed, is reached
// only after the person answered the question about that one address.
//
// What it proves: Connect in Settings sends no token to a name that leads to this computer, says the service could not be reached in words that name no address, and keeps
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
import type { ServerIdentity } from '../../../../test/support/integration-servers.js'
import { answerQuestion, questionGone, waitQuestion } from '../../../../test/support/question-support.js'
import { HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'

/** The name the browser has for the hosted service, which the run maps to a fixture on loopback or lets through to it. */
const HOST = 'pins.fixture.test'
const UNREACHABLE_WORDS = FAILURE_WORDS.network

let identity: ServerIdentity
let hosted: Awaited<ReturnType<typeof startFixturePinningService>>
let local: Awaited<ReturnType<typeof startFixturePinningService>>
let app: ElectronApplication | undefined
let chrome: Page

beforeAll(async () => {
  identity = serverIdentity([HOST])
  hosted = await startFixturePinningService({ tls: { cert: identity.cert, key: identity.key }, name: HOST })
  local = await startFixturePinningService()
}, 120_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await Promise.all([hosted?.close(), local?.close()])
  identity?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Ends the launch there is, and starts another with `env` and `args`. */
async function relaunch (env: Record<string, string>, args: string[] = []): Promise<void> {
  await app?.close().catch(() => {})
  const launched = await launchShell({ env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ...env }, args })
  app = launched.app
  chrome = launched.chrome
}

async function openSection (): Promise<Page> {
  const page = await openPackagePage(app as ElectronApplication, chrome, 'orivon.ipfs')
  await page.waitForSelector('#row-pinning-service')
  // The form is drawn once the pinning integration has said what it keeps.
  expect(await waitFor(async () => await page.locator('#pinning-connect').isVisible())).toBe(true)
  return page
}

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
  expect(await waitFor(async () => (await page.locator('#pinning-problem').count()) === 1)).toBe(true)
  expect(await page.locator('#pinning-problem').textContent()).toBe(UNREACHABLE_WORDS)
  expect(hosted.requests, 'nothing was sent to the name, and with it no token').toEqual([])
  expect(await page.locator('#pinning-host').count()).toBe(0)
  expect(await page.locator('#row-pinning-service').innerText(), 'the page names no address').not.toMatch(new RegExp(`127\\.0\\.0\\.1|${port}`))
  expect(await questionGone(app as ElectronApplication), 'a name is not asked about: only an address typed on this computer is').toBe(true)
  page = await openSection()
  expect(await page.locator('#pinning-host').count(), 'nothing was kept').toBe(0)

  // A name whose connection is let through, as one that leads to a public server: the token reaches it, and only it.
  await relaunch(identity.env({ [`${HOST}:443`]: Number(port) }))
  page = await openSection()
  await connect(page, { url: `https://${HOST}`, token: hosted.token })
  expect(await waitFor(async () => (await page.locator('#pinning-host').count()) === 1)).toBe(true)
  expect(await page.locator('#pinning-host').textContent()).toBe(`Connected to ${HOST}`)
  expect(reads(hosted)).toEqual(['GET /pins true'])
  for (const request of hosted.requests) expect(`${request.path}${request.query}${request.body}`).not.toContain(hosted.token)
  expect(await page.content(), 'the page holds no token').not.toContain(hosted.token)
  expect(await questionGone(app as ElectronApplication), 'a hosted name is not asked about').toBe(true)
  await page.click('#pinning-forget')
  expect(await waitFor(async () => (await page.locator('#pinning-url').count()) === 1)).toBe(true)

  // A service on this computer, whose address the person typed: the person is asked about that one address, and the service is reached once they allow it.
  local.requests.length = 0
  await connect(page, { url: local.url, token: local.token })
  await waitQuestion(app as ElectronApplication)
  expect(local.requests, 'nothing reached the service before the person answered').toEqual([])
  await answerQuestion(app as ElectronApplication, 'Allow')
  expect(await waitFor(async () => (await page.locator('#pinning-host').count()) === 1)).toBe(true)
  expect(reads(local)).toEqual(['GET /pins true'])
  expect(hosted.requests.length, 'the hosted service was asked once in all').toBe(1)
}, QA_TEST_TIMEOUT_MS * 3)

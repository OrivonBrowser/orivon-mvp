// Connecting a pinning service on the IPFS package page, in the real shell, against a fixture service that implements the part of the Pinning Service API the browser
// uses: the address and the token are checked for their shape before anything is asked, the service is asked once whether it takes the token, and
// only a service that does is kept. The token is sealed by the pinning integration with its own secret and kept in its own page's storage, goes to the service in a header
// and nowhere else, and the package's page is never given it back. Forgetting the service takes it away from the page and from every later visit. The fixture service is on this computer, which the pinning integration
// may reach only at the person's own word for that one address: the first time it is asked, a question names the address, and the answer is held for the next.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-pinning-setup.test.ts
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixturePinningService } from '../../../../test/apps/pinning-service/service.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { answerQuestion, questionGone, readQuestion, waitQuestion } from '../../../../test/support/question-support.js'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../gui/paths.js'
import { IPFS_PACKET } from '../listing.js'
import { readReportText } from './ipfs-publish-report-support.js'

let app: ElectronApplication
let chrome: Page
let profile = ''
let service: Awaited<ReturnType<typeof startFixturePinningService>>
/** The node the declaration that draws the package's page runs against: a test build leaves that declaration off unless a stand-in node is named. */
let node: Awaited<ReturnType<typeof startNamedGateway>>

beforeAll(async () => {
  service = await startFixturePinningService()
  node = await startNamedGateway({})
  const launched = await launchShell({
    seedProfile: async (dir) => { profile = dir },
    env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ORIVON_TEST_IPFS_NODE: node.url }
  })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await service.close()
  await node.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

/** The file an earlier version kept the connection in: the integration seals it in its own page now, so nothing writes this file. */
const credentialsFile = (): string => join(profile, 'pinning-credentials.json')

/** Every regular file under the profile (a socket or a link is not one). */
const filesUnder = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  try { const stat = statSync(path); return stat.isDirectory() ? filesUnder(path) : stat.isFile() ? [path] : [] } catch { return [] }
})

/** The package's own page, drawn in the node declaration's session: the pinning section is its, and it calls the pinning code with the node's grants. */
async function openSection (): Promise<Page> {
  await openPackagePage(app, chrome, 'orivon.ipfs')
  expect(await waitFor(() => drawnPage(app, IPFS_GUI_URL) !== undefined, 60_000)).toBe(true)
  const page = drawnPage(app, IPFS_GUI_URL) as Page
  await page.waitForSelector('#pinning-form, #pinning-connected', { state: 'attached' })
  return page
}

const shown = async (page: Page, selector: string): Promise<boolean> => await page.locator(selector).isVisible()
const said = async (page: Page, selector: string): Promise<string> => (await page.locator(selector).textContent()) ?? ''

/** Types into the form and presses Connect; the token field is emptied by the page as it is sent. */
async function connect (page: Page, fields: { url: string, gateway?: string, token: string }): Promise<void> {
  await page.fill('#pinning-url', fields.url)
  await page.fill('#pinning-gateway-url', fields.gateway ?? '')
  await page.fill('#pinning-token', fields.token)
  await page.click('#pinning-connect')
}

it('[app:ipfs-pinning-service-connect] [app:package-gui-calls-the-codes-its-drawing-declaration-holds] keeps a service only after it accepts the token, seals the token in the profile and shows the page a host name alone', async () => {
  const page = await openSection()
  // The form is drawn once the pinning integration has answered what is kept; it starts when the page first asks.
  expect(await waitFor(async () => await page.locator('#pinning-connect').isVisible())).toBe(true)
  const words = await page.locator('body').innerText()
  expect(words).toMatch(/copy of everything in that folder/)
  expect(words).toMatch(/you pay it|for as long as you pay/)
  expect(await page.locator('#pinning-connect').isVisible()).toBe(true)

  // An address that is not an address, and a token with a space in it, are refused before the service is asked anything.
  await connect(page, { url: 'pins.example', token: service.token })
  expect(await waitFor(async () => (await said(page, '#pinning-url-problem')) !== '')).toBe(true)
  await connect(page, { url: service.url, token: 'two words in a token' })
  expect(await waitFor(async () => (await said(page, '#pinning-token-problem')) !== '')).toBe(true)
  expect(service.requests).toEqual([])
  expect(await questionGone(app)).toBe(true)

  // A service that does not take the token is asked once, and nothing is kept. The address is this computer's, so the person is asked first, once, for that address alone.
  await connect(page, { url: service.url, token: 'a-token-this-service-never-made' })
  const asked = await readQuestion(await waitQuestion(app))
  expect(asked.message).toContain('127.0.0.1')
  expect(asked.detail).toContain('Pinning service')
  expect(service.requests).toEqual([])
  await answerQuestion(app, 'Allow')
  expect(await waitFor(async () => (await page.locator('#pinning-token-problem').textContent()) === 'the service did not accept the token')).toBe(true)
  expect(service.requests.map((request) => `${request.method} ${request.path} ${String(request.authorized)}`)).toEqual(['GET /pins false'])
  expect(existsSync(credentialsFile()) && readFileSync(credentialsFile(), 'utf8').includes('never-made')).toBe(false)
  expect(await shown(page, '#pinning-connected')).toBe(false)
  expect(await questionGone(app)).toBe(true)

  // The token it does take: the page is told the host and where the token is kept, not the token.
  service.requests.length = 0
  await connect(page, { url: `${service.url}/`, token: service.token })
  expect(await waitFor(async () => await shown(page, '#pinning-connected'))).toBe(true)
  const port = new URL(service.url).port
  expect(await page.locator('#pinning-host').textContent()).toBe(`Connected to 127.0.0.1:${port}`)
  expect(await page.locator('#pinning-persistence').textContent()).toMatch(/system keyring/)
  expect(service.requests.map((request) => `${request.method} ${request.path} ${String(request.authorized)}`)).toEqual(['GET /pins true'])
  expect(await questionGone(app)).toBe(true)
  for (const request of service.requests) expect(`${request.path}${request.query}${request.body}`).not.toContain(service.token)
  // The report states that a service is set and how the page's own setup calls ended, in closed words: never the address or the token.
  const stated = async (): Promise<{ readonly service?: string, readonly setups?: Record<string, number> } | undefined> => (JSON.parse(await readReportText(app, chrome)) as { diagnostics: { packages?: Record<string, { service?: string, setups?: Record<string, number> }> } }).diagnostics.packages?.['ipfs-pinning']
  let reported = await stated()
  for (let attempt = 0; attempt < 10 && reported?.service !== 'set'; attempt++) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 1_000) })
    reported = await stated()
  }
  expect(reported?.service).toBe('set')
  expect(reported?.setups?.['kept']).toBeGreaterThanOrEqual(1)
  expect(JSON.stringify(reported)).not.toMatch(new RegExp(`${service.token}|127\\.0\\.0\\.1|${port}`))

  // Sealed: no file of the profile holds the token as it was typed, the browser's own vault file is not written, and the page's text and markup hold no token.
  expect(existsSync(credentialsFile())).toBe(false)
  expect(filesUnder(profile).filter((path) => readFileSync(path).includes(service.token))).toEqual([])
  expect(await page.content()).not.toContain(service.token)
  // Every box that holds typed text is empty; the node settings' two switches beside the form are checkboxes, which carry the value a checkbox has without one.
  expect(await page.evaluate(() => [...document.querySelectorAll('input')].filter((input) => input.type !== 'checkbox').map((input) => input.value).join(''))).toBe('')

  // A new visit finds it kept, and Forget takes it away from the page and from the visit after it.
  const again = await openSection()
  expect(await again.locator('#pinning-host').textContent()).toBe(`Connected to 127.0.0.1:${port}`)
  await again.click('#pinning-forget')
  expect(await waitFor(async () => await shown(again, '#pinning-form'))).toBe(true)
  expect(await shown(again, '#pinning-connected')).toBe(false)
  const afterForget = await openSection()
  expect(await waitFor(async () => await afterForget.locator('#pinning-url').isVisible())).toBe(true)
  expect(await shown(afterForget, '#pinning-connected')).toBe(false)
  const requestsAtForget = service.requests.length
  expect(requestsAtForget).toBe(1)
  // The report says the service is gone, and counts the forget.
  let forgotten = await stated()
  for (let attempt = 0; attempt < 10 && forgotten?.service !== 'none'; attempt++) {
    await new Promise<void>((resolve) => { setTimeout(resolve, 1_000) })
    forgotten = await stated()
  }
  expect(forgotten?.service).toBe('none')
  expect(forgotten?.setups?.['forgotten']).toBeGreaterThanOrEqual(1)
}, QA_TEST_TIMEOUT_MS)

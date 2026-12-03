// A hosted pinning service is reached only at a public address. The token goes to the service by its name, and a name can lead anywhere: it is looked up before
// anything is sent, and the address each answer came from is judged as well, so a name that leads to this computer, or came to lead there after it was looked up,
// never gets a token it was not meant for and never has its answer believed. The service here is a fixture behind a hosted name that the run maps to loopback, and the
// run says whether the check is told the name is a public website (a fixture whose connection is let through), a name it is told is public that connects to this
// computer (a name that was re-pointed), or nothing (a name the resolver rules send to this computer, which the lookup sees as it is).
//
// What it proves: Connect in Settings sends no token to a name that leads to this computer and says so in words that name no address; a name re-pointed after the
// lookup has its answer thrown away and nothing is kept; a service that is let through is kept as ever; a service on this computer is kept as ever and is never counted;
// and the report counts the refusals by road and reason, never by name or address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-hosted-road-pinning.test.ts
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { FAILURE_WORDS } from '../../src/packages/ipfs/main/pinning/pin-wire.js'
import { startFixturePinningService } from '../apps/pinning-service/service.mjs'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { openPackagePage } from '../support/package-gui-support.js'
import { hostedRefusals, nameFixtures } from './hosted-road-support.js'

/** The name the browser has for the hosted service, which the run maps to a fixture on loopback. */
const HOST = 'pins.fixture.test'
const LOCAL_WORDS = FAILURE_WORDS['local-address']

let app: ElectronApplication
let chrome: Page
let profile = ''
let dir: string
let hosted: Awaited<ReturnType<typeof startFixturePinningService>>
let local: Awaited<ReturnType<typeof startFixturePinningService>>

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-hosted-road-pinning-e2e-'))
  const tls = selfSigned(dir, [HOST])
  hosted = await startFixturePinningService({ tls, name: HOST })
  local = await startFixturePinningService()
  const rules = `--host-resolver-rules=MAP ${HOST} 127.0.0.1, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
  const launched = await launchShell({
    seedProfile: async (folder) => { profile = folder },
    env: { ORIVON_TEST_PASSWORD_KEYRING: '1' },
    args: [rules, `--ignore-certificate-errors-spki-list=${tls.spki}`]
  })
  app = launched.app
  chrome = launched.chrome
  await nameFixtures(app, [])
}, 120_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await Promise.all([hosted?.close(), local?.close()])
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const credentialsFile = (): string => join(profile, 'pinning-credentials.json')
const credentials = (): string => existsSync(credentialsFile()) ? readFileSync(credentialsFile(), 'utf8') : ''
/** Whether a pinning service is sealed in the profile. */
const held = (): boolean => credentials().includes('"ipfs-pinning"')

async function openSection (): Promise<Page> {
  const page = await openPackagePage(app, chrome, 'orivon.ipfs')
  await page.waitForSelector('#row-pinning-service')
  return page
}

/** Types into the form and presses Connect. */
async function connect (page: Page, fields: { url: string, token: string }): Promise<void> {
  await page.fill('#pinning-url', fields.url)
  await page.fill('#pinning-gateway-url', '')
  await page.fill('#pinning-token', fields.token)
  await page.click('#pinning-connect')
}

/** Connects and returns the problem the page states, once it states one. */
async function connectRefused (page: Page): Promise<string> {
  await connect(page, { url: hosted.url, token: hosted.token })
  expect(await waitFor(async () => (await page.locator('#pinning-problem').count()) === 1)).toBe(true)
  return (await page.locator('#pinning-problem').textContent()) ?? ''
}

it('[app:hosted-pinning-service-judged-by-address] a token is not sent to a hosted name that leads to this computer, a name re-pointed after it was looked up has its answer thrown away, and a service that is let through and one on this computer are kept as ever', async () => {
  const page = await openSection()

  // A name that leads to this computer when it is looked up: nothing is sent, so the token never arrives and nothing is kept.
  expect(await connectRefused(page)).toBe(LOCAL_WORDS)
  expect(hosted.requests, 'nothing was sent to the name, and with it no token').toEqual([])
  expect(await page.locator('#pinning-host').count()).toBe(0)
  expect(held(), 'nothing was kept').toBe(false)
  const looked = (await hostedRefusals(app)).pinning
  expect(Object.keys(looked), 'counted by reason alone').toEqual(['inside'])
  expect(looked['inside']).toBeGreaterThan(0)

  // A name the check is told is public that connects to this computer, as a name whose answer changed after it was looked up does: the answer is thrown
  // away unread, and the page says the same, with nothing kept.
  await nameFixtures(app, [], [HOST])
  expect(await connectRefused(page)).toBe(LOCAL_WORDS)
  expect(await page.locator('#pinning-host').count()).toBe(0)
  expect(held(), 'nothing was kept').toBe(false)
  const rebound = (await hostedRefusals(app)).pinning
  expect(rebound['connected-inside']).toBeGreaterThan(0)
  expect(rebound['inside'], 'the first refusal is not counted again').toBe(looked['inside'])
  expect(await page.locator('#row-pinning-service').innerText(), 'the page names no address').not.toMatch(new RegExp(`127\\.0\\.0\\.1|${new URL(hosted.url).port}`))

  // A name that is a website of the run's own: its connection to this computer is let through, and the token reaches it.
  await nameFixtures(app, [HOST])
  hosted.requests.length = 0
  await connect(page, { url: hosted.url, token: hosted.token })
  expect(await waitFor(async () => (await page.locator('#pinning-host').count()) === 1)).toBe(true)
  expect(hosted.requests.map((request) => `${request.method} ${request.path} ${String(request.authorized)}`)).toEqual(['GET /pins true'])
  expect(held(), 'the service is kept').toBe(true)
  expect(credentials(), 'the token is sealed in the profile, not written out').not.toContain(hosted.token)
  expect((await hostedRefusals(app)).pinning, 'a service that is let through is not counted').toEqual(rebound)
  await page.click('#pinning-forget')
  expect(await waitFor(async () => (await page.locator('#pinning-url').count()) === 1)).toBe(true)

  // A service on this computer, whose address the person typed: it is reached directly at that address and is not judged by a name, so nothing is counted.
  local.requests.length = 0
  await connect(page, { url: local.url, token: local.token })
  expect(await waitFor(async () => (await page.locator('#pinning-host').count()) === 1)).toBe(true)
  expect(local.requests.map((request) => `${request.method} ${request.path} ${String(request.authorized)}`)).toEqual(['GET /pins true'])
  expect((await hostedRefusals(app)).pinning).toEqual(rebound)
  expect(JSON.stringify(await hostedRefusals(app)), 'the report holds no name or address').not.toMatch(new RegExp(`127\\.0\\.0\\.1|fixture|${new URL(hosted.url).port}`))
}, QA_TEST_TIMEOUT_MS)

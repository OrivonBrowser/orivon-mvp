// Connecting a pinning service on the IPFS package page, in the real shell, against a fixture service that implements the part of the Pinning Service API the browser
// uses: the address and the token are checked for their shape before anything is asked, the service is asked once whether it takes the token, and
// only a service that does is kept. The token is sealed in the profile's credential file, goes to the service in a header and nowhere else, and the page
// is never given it back. Forgetting the service removes it from the file as well.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-pinning-setup.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixturePinningService } from '../../../../test/apps/pinning-service/service.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'

let app: ElectronApplication
let chrome: Page
let profile = ''
let service: Awaited<ReturnType<typeof startFixturePinningService>>

beforeAll(async () => {
  service = await startFixturePinningService()
  const launched = await launchShell({
    seedProfile: async (dir) => { profile = dir },
    env: { ORIVON_TEST_PASSWORD_KEYRING: '1' }
  })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await service.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const credentialsFile = (): string => join(profile, 'pinning-credentials.json')

async function openSection (): Promise<Page> {
  const page = await openPackagePage(app, chrome, 'orivon.ipfs')
  await page.waitForSelector('#row-pinning-service')
  return page
}

/** Types into the form and presses Connect; the token field is emptied by the page as it is sent. */
async function connect (page: Page, fields: { url: string, gateway?: string, token: string }): Promise<void> {
  await page.fill('#pinning-url', fields.url)
  await page.fill('#pinning-gateway-url', fields.gateway ?? '')
  await page.fill('#pinning-token', fields.token)
  await page.click('#pinning-connect')
}

it('[app:ipfs-pinning-service-connect] keeps a service only after it accepts the token, seals the token in the profile and shows the page a host name alone', async () => {
  const page = await openSection()
  const words = await page.locator('#row-pinning-service').innerText()
  expect(words).toMatch(/copy of everything in that folder/)
  expect(words).toMatch(/you pay it|for as long as you pay/)
  expect(await page.locator('#pinning-connect').isVisible()).toBe(true)

  // An address that is not an address, and a token with a space in it, are refused before the service is asked anything.
  await connect(page, { url: 'pins.example', token: service.token })
  expect(await waitFor(async () => (await page.locator('#pinning-url-problem').count()) === 1)).toBe(true)
  await connect(page, { url: service.url, token: 'two words in a token' })
  expect(await waitFor(async () => (await page.locator('#pinning-token-problem').count()) === 1)).toBe(true)
  expect(service.requests).toEqual([])

  // A service that does not take the token is asked once, and nothing is kept.
  await connect(page, { url: service.url, token: 'a-token-this-service-never-made' })
  expect(await waitFor(async () => (await page.locator('#pinning-token-problem').textContent()) === 'the service did not accept the token')).toBe(true)
  expect(service.requests.map((request) => `${request.method} ${request.path} ${String(request.authorized)}`)).toEqual(['GET /pins false'])
  expect(existsSync(credentialsFile()) && readFileSync(credentialsFile(), 'utf8').includes('never-made')).toBe(false)
  expect(await page.locator('#pinning-host').count()).toBe(0)

  // The token it does take: the page is told the host and where the token is kept, not the token.
  service.requests.length = 0
  await connect(page, { url: `${service.url}/`, token: service.token })
  expect(await waitFor(async () => (await page.locator('#pinning-host').count()) === 1)).toBe(true)
  const port = new URL(service.url).port
  expect(await page.locator('#pinning-host').textContent()).toBe(`Connected to 127.0.0.1:${port}`)
  expect(await page.locator('#pinning-persistence').textContent()).toMatch(/system keyring/)
  expect(service.requests.map((request) => `${request.method} ${request.path} ${String(request.authorized)}`)).toEqual(['GET /pins true'])
  for (const request of service.requests) expect(`${request.path}${request.query}${request.body}`).not.toContain(service.token)

  // Sealed in the profile: the file holds neither the token nor the address, and the page's text and markup hold no token.
  expect(existsSync(credentialsFile())).toBe(true)
  const file = readFileSync(credentialsFile(), 'utf8')
  for (const secret of [service.token, '127.0.0.1', port]) expect(file).not.toContain(secret)
  expect(await page.content()).not.toContain(service.token)
  // Every box that holds typed text is empty; the node settings' two switches beside the form are checkboxes, which carry the value a checkbox has without one.
  expect(await page.evaluate(() => [...document.querySelectorAll('input')].filter((input) => input.type !== 'checkbox').map((input) => input.value).join(''))).toBe('')

  // A new visit finds it kept, and Forget takes it away from the page and the file.
  const again = await openSection()
  expect(await again.locator('#pinning-host').textContent()).toBe(`Connected to 127.0.0.1:${port}`)
  await again.click('#pinning-forget')
  expect(await waitFor(async () => (await again.locator('#pinning-url').count()) === 1)).toBe(true)
  expect(await again.locator('#pinning-host').count()).toBe(0)
  expect(await waitFor(async () => !readFileSync(credentialsFile(), 'utf8').includes('"ipfs-pinning"'))).toBe(true)
  const requestsAtForget = service.requests.length
  expect(requestsAtForget).toBe(1)
}, QA_TEST_TIMEOUT_MS)

// A hosted model service of the Models page is reached only at a public address. The key goes to the service by its name, and a name can lead anywhere: it is
// looked up before anything is sent, and the address each answer came from is judged as well, so a name that leads to this computer, or came to lead there after it
// was looked up, never gets a key it was not meant for and never has its answer believed. The hosted name here is mapped to a fixture on loopback, and the run says
// whether the check is told it is a public website (a fixture whose connection is let through), a name it is told is public that connects to this computer (a name that
// was re-pointed), or that it leads to this computer (a name that leads there when it is looked up).
//
// What it proves: a key is not sent to a name that leads to this computer, and the sheet says so in words that name no address; a name re-pointed after the lookup has
// its answer thrown away and nothing is kept; a service that is let through is connected as ever; a server on this computer is connected as ever and is never counted;
// a connection kept before its name moved is refused on each call, says so in its row, walks the call on to the next connection and connects again once the name leads
// where it did; and the report counts the refusals by road and reason, never by name or address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-hosted-road-models.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { FAILURE_WORDS } from '../../src/main/standards/model-providers/failure-kinds.js'
import type { ConnectionView } from '../../src/main/standards/model-providers/model-service.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { hostedRefusals, nameFixtures } from './hosted-road-support.js'
import { seam } from './install-seam-support.js'
import { FIXTURE_KEY, KEYRING_ENV, hook } from './model-provider-support.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { addKeyConnection, addServerConnection, healthOf, noticeOf, openModels, rowOf, sheetOf, textWhen } from './models-page-support.js'

/** The name the browser has for the hosted service, which the run maps to a fixture on loopback. */
const HOST = 'api.openai.com'
const OPENAI = 'Work OpenAI'
const OLLAMA = 'Home Ollama'
const LOCAL_WORDS = FAILURE_WORDS['local-address']

let dir: string
let run: ModelRun
let page: Page
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let openai: ModelServer
let ollama: ModelServer

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-hosted-road-models-e2e-'))
  const certificate = selfSigned(dir, [HOST])
  openai = await startModelServer({ flavor: 'openai', key: FIXTURE_KEY, tls: certificate })
  ollama = await startModelServer({ flavor: 'ollama' })
  const rules = [`MAP ${HOST} 127.0.0.1:${String(openai.port)}`, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1']
  run = await launchModels({ env: { ...KEYRING_ENV }, args: [`--host-resolver-rules=${rules.join(', ')}`, `--ignore-certificate-errors-spki-list=${certificate.spki}`], names: [] })
  asker = await run.consumer('model-asker')
  page = await openModels(run)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await Promise.all([openai, ollama].map(async (server) => { await server?.close().catch(() => {}) }))
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const connections = async (): Promise<readonly ConnectionView[]> => await hook<readonly ConnectionView[]>(run.app, 'connections')
const idOf = async (name: string): Promise<string> => (await connections()).find((each) => each.name === name)?.id ?? ''
const pageText = async (): Promise<string> => await page.evaluate(() => document.body.innerText)
const answered = async (): Promise<void> => { expect((await run.chat(asker, 'script:plain')).final?.stopReason).toBe('end') }
const sheetMessage = async (): Promise<string> => await textWhen(async () => (await sheetOf(page).locator('.sheet-message').textContent()) ?? '', /could not check it/)
const posts = (server: ModelServer): number => server.requests.filter((request) => request.method === 'POST').length
const placeFirst = async (name: string): Promise<void> => {
  const placed = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', `builtin:${await idOf(name)}`, 'LLM_0_1', 0)
  if (!placed.ok) throw new Error(`the row of ${name} was not placed: ${JSON.stringify(placed)}`)
}

/** Tries to add the key and returns what the sheet says, then closes the sheet. */
async function addRefused (): Promise<string> {
  await addKeyConnection(page, { kind: 'openai', name: OPENAI, key: FIXTURE_KEY })
  const words = await sheetMessage()
  await sheetOf(page).locator('button', { hasText: 'Cancel' }).click()
  await sheetOf(page).waitFor({ state: 'detached' })
  return words
}

it('[app:hosted-model-service-judged-by-address] a key is not sent to a hosted name that leads to this computer, a name re-pointed after it was looked up has its answer thrown away, and a service that is let through and a server on this computer connect as ever', async () => {
  // A name that leads to this computer when it is looked up: nothing is sent, so the key never arrives.
  await nameFixtures(run.app, [], [], [HOST])
  openai.requests.length = 0
  expect(await addRefused()).toBe(`Orivon could not check it: ${LOCAL_WORDS}.`)
  expect(openai.requests, 'nothing was sent to the name, and with it no key').toEqual([])
  expect(await connections(), 'nothing was kept').toEqual([])
  const looked = (await hostedRefusals(run.app)).models
  expect(Object.keys(looked), 'counted by reason alone').toEqual(['inside'])
  expect(looked['inside']).toBeGreaterThan(0)

  // A name the check is told is public that connects to this computer, as a name whose answer changed after it was looked up does: the answer is thrown
  // away unread, and the sheet says the same, with nothing kept.
  await nameFixtures(run.app, [], [HOST])
  expect(await addRefused()).toBe(`Orivon could not check it: ${LOCAL_WORDS}.`)
  expect(await connections(), 'nothing was kept').toEqual([])
  const rebound = (await hostedRefusals(run.app)).models
  expect(rebound['connected-inside']).toBeGreaterThan(0)
  expect(rebound['inside'], 'the first refusal is not counted again').toBe(looked['inside'])
  expect(await pageText(), 'the page names no address').not.toMatch(new RegExp(`127\\.0\\.0\\.1|localhost|${String(openai.port)}`))

  // A name that is a website of the run's own: its connection to this computer is let through, and the key reaches it.
  await nameFixtures(run.app, [HOST])
  openai.requests.length = 0
  await addKeyConnection(page, { kind: 'openai', name: OPENAI, key: FIXTURE_KEY })
  await textWhen(async () => (await noticeOf(page).textContent()) ?? '', /Connected Work OpenAI\./)
  await rowOf(page, OPENAI).waitFor()
  expect(openai.requests.at(-1)?.headers['authorization'], 'the service was asked with the key').toBe(`Bearer ${FIXTURE_KEY}`)
  expect((await hostedRefusals(run.app)).models, 'a service that is let through is not counted').toEqual(rebound)

  // A server the person typed the address of: it is reached directly at that address and is not judged by a name, so nothing is counted for it.
  ollama.requests.length = 0
  await addServerConnection(page, { kind: 'ollama', name: OLLAMA, address: ollama.baseUrl })
  await textWhen(async () => (await noticeOf(page).textContent()) ?? '', /Connected Home Ollama\./)
  await rowOf(page, OLLAMA).waitFor()
  expect(ollama.requests.length).toBeGreaterThan(0)
  expect((await hostedRefusals(run.app)).models).toEqual(rebound)
  expect(JSON.stringify(await hostedRefusals(run.app)), 'the report holds no name or address').not.toMatch(new RegExp(`127\\.0\\.0\\.1|openai|${String(openai.port)}`))
}, QA_TEST_TIMEOUT_MS)

it('[app:hosted-model-service-moved-name-is-refused-on-each-call] a connection kept before its name moved is refused on each call without a key being sent, the call walks on, the row says why, and it connects again once the name leads where it did', async () => {
  const before = (await hostedRefusals(run.app)).models
  // The scripted models of the run come first by default: the hosted connection is placed first, the server of this computer after it.
  await placeFirst(OLLAMA)
  await placeFirst(OPENAI)

  // The name now leads to this computer when it is looked up.
  await nameFixtures(run.app, [], [], [HOST])
  openai.requests.length = 0
  await answered()
  expect(openai.requests, 'the key was not sent').toEqual([])
  const failing = await textWhen(async () => await healthOf(page, OPENAI), /^Failing since /)
  expect(failing).toMatch(/^Failing since (?:\d{4}-\d\d-\d\d )?\d\d:\d\d: /)
  expect(failing.endsWith(LOCAL_WORDS), failing).toBe(true)
  expect((await hostedRefusals(run.app)).models['inside']).toBe((before['inside'] ?? 0) + 1)

  // Then it leads there when it is looked up and elsewhere when the request connects: the call walks on again and the answer is not used.
  await nameFixtures(run.app, [], [HOST])
  await answered()
  expect((await hostedRefusals(run.app)).models['connected-inside']).toBe((before['connected-inside'] ?? 0) + 1)
  expect(await healthOf(page, OPENAI)).toMatch(/^Failing since /)

  // Where the name leads again, the row asks again and connects.
  await nameFixtures(run.app, [HOST])
  await rowOf(page, OPENAI).locator('button', { hasText: 'Check again' }).click()
  await textWhen(async () => await healthOf(page, OPENAI), /^Connected$/)
  openai.requests.length = 0
  await answered()
  expect(posts(openai), 'the connection answers first again').toBe(1)
  expect(JSON.stringify(await hostedRefusals(run.app))).not.toMatch(new RegExp(`127\\.0\\.0\\.1|openai|${String(openai.port)}`))
}, QA_TEST_TIMEOUT_MS)

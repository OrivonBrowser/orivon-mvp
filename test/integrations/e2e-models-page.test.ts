// The Models page of orivon://settings/integrations in the real shell: the person connects an API key and a server on this computer through its sheets, reads how each
// connection is doing and what it answered today, moves one in the order the base asks them, sees a failure in words, removes one, connects their own
// Claude Code, and finds it all again after a restart. Hosted services are fixtures (test/integrations/model-server.ts) behind the names the browser has for
// them; a server of this computer is a fixture on loopback; the person's Claude Code is the fixture program of test/integrations/claude-code-fixture.mjs.
//
// What it proves: a key is typed once into a masked field, held by the credential vault and never drawn again; a server that is not on this computer or a home
// network is refused in words before anything is asked of it; the order the page shows is the order the base asks; a failing key, a spent plan and a service that
// cannot be reached each read in the words of their kind, and the buttons to recover work; removing asks once and takes the key and the row away; connections,
// their order and the setting about who pays survive a restart; the page follows the base without being reloaded; and the person chooses a model and an effort
// on a connected row (the models their Claude Code lists, or the ones a service lists), which is what the next call that names no model runs, with a line for a
// choice the connection no longer offers and a button that asks Claude Code for its models again.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-models-page.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ConnectionView } from '../../src/main/standards/model-providers/model-service.js'
import { selfSigned } from '../support/self-signed.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { CLAUDE_CODE_ID } from '../../src/main/standards/claude-code/limits.js'
import { API_KEY_LOGIN, MAX_PLAN, RECORDED_MODELS, fixtureFiles } from './claude-code-support.js'
import type { FixtureFiles } from './claude-code-support.js'
import { seam } from './install-seam-support.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { FIXTURE_KEY, KEYRING_ENV, hook, profileFile } from './model-provider-support.js'
import { launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { addKeyConnection, addServerConnection, buttonsOf, choiceNotes, effortSelectOf, fallbackOnDisk, healthOf, modelSelectOf, noticeOf, openModels, openSheet, optionsOf, refusalOf, rowListed, rowNames, rowOf, shownIn, sheetOf, textWhen } from './models-page-support.js'

const WRONG_KEY = 'sk-e2e-wrong-0123456789'
const ANTHROPIC = 'Work Anthropic'
const OPENAI = 'Work OpenAI'
const OLLAMA = 'Home Ollama'
/** The models the Anthropic fixture lists: the one that answers and takes no effort, then two the library marks as taking the five levels. */
const PLAIN = 'claude-sonnet-4-5'
const THINKS = 'claude-sonnet-5-5'
const OPUS = 'claude-opus-4-8'
const LEVELS = ['Model’s default', 'Low', 'Medium', 'High', 'Extra high', 'Max']

let dir: string
let fixture: FixtureFiles
let run: ModelRun
let page: Page
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let anthropic: ModelServer
let openai: ModelServer
let ollama: ModelServer
let launchArgs: string[]

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-models-page-e2e-'))
  fixture = fixtureFiles(dir)
  const certificate = selfSigned(dir, ['api.anthropic.com', 'api.openai.com'])
  anthropic = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate, models: [PLAIN, THINKS, OPUS], names: { [THINKS]: 'Claude Sonnet 5.5', [OPUS]: 'Claude Opus 4.8' } })
  openai = await startModelServer({ flavor: 'openai', key: FIXTURE_KEY, tls: certificate })
  ollama = await startModelServer({ flavor: 'ollama' })
  const maps = [`MAP api.anthropic.com 127.0.0.1:${String(anthropic.port)}`, `MAP api.openai.com 127.0.0.1:${String(openai.port)}`]
  launchArgs = [`--host-resolver-rules=${[...maps, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1'].join(', ')}`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]
  run = await launchModels({ env: { ...KEYRING_ENV, ...fixture.env }, args: launchArgs })
  asker = await run.consumer('model-asker')
  page = await openModels(run)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await Promise.all([anthropic, openai, ollama].map(async (server) => { await server?.close().catch(() => {}) }))
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const connections = async (): Promise<readonly ConnectionView[]> => await hook<readonly ConnectionView[]>(run.app, 'connections')
const idOf = async (name: string): Promise<string> => (await connections()).find((each) => each.name === name)?.id ?? ''
const pageText = async (): Promise<string> => await page.evaluate(() => document.body.innerText)
const answered = async (): Promise<void> => { expect((await run.chat(asker, 'script:plain')).final?.stopReason).toBe('end') }
const usageOf = async (name: string): Promise<string> => (await rowOf(page, name).locator('.model-usage').textContent()) ?? ''
const placeAt = async (name: string, index: number): Promise<void> => {
  const placed = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', `builtin:${await idOf(name)}`, 'LLM_0_1', index)
  if (!placed.ok) throw new Error(`the row of ${name} was not placed: ${JSON.stringify(placed)}`)
}

it('[app:models-page-starts-empty-and-says-how-to-connect] with no connection the page says none is connected, offers the ways to connect one, names the rows of other integrations that also answer, and keeps the setting about who pays off', async () => {
  expect(await page.locator('.models .empty-state').isVisible()).toBe(true)
  expect(await page.locator('.models .empty-state').textContent()).toContain('No model is connected')
  expect(await page.locator('.model-row').count()).toBe(0)
  const buttons = await page.locator('.models-add button').allTextContents()
  expect(buttons).toEqual(expect.arrayContaining(['Add an API key', 'Add a server on this computer', 'Connect your Claude Code']))
  expect(await page.locator('.models-others').textContent()).toMatch(/more integrations also answer/)
  expect(await page.locator('.models-fallback input').isChecked()).toBe(false)
  expect(await page.locator('.models-fallback').textContent()).toMatch(/can cost money/)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-connects-an-api-key-and-never-shows-it-again] a key typed in the masked field of the sheet is checked with the service, held by the vault and kept in no file or page: the row says connected, how it is paid and which models it offers, and a key the service refuses is told in words with nothing kept', async () => {
  anthropic.requests.length = 0
  const sheet = await openSheet(page, 'Add an API key')
  expect(await sheet.textContent()).toMatch(/never shown again/)
  expect(await sheet.locator('input[type=password]').count()).toBe(1)
  expect(await sheet.locator('[aria-label="Address of the server"]').isVisible(), 'a hosted service has its own address: none is asked').toBe(false)
  await sheet.locator('button', { hasText: 'Cancel' }).click()
  await sheetOf(page).waitFor({ state: 'detached' })

  await addKeyConnection(page, { kind: 'anthropic', name: 'Wrong key', key: WRONG_KEY })
  const refused = await textWhen(async () => (await sheetOf(page).locator('.sheet-message').textContent()) ?? '', /could not check it/)
  expect(refused).toBe('Orivon could not check it: the provider did not accept the sign-in or the key.')
  expect(await page.locator('.model-row').count(), 'nothing was kept').toBe(0)
  expect(await connections()).toEqual([])
  await sheetOf(page).locator('button', { hasText: 'Cancel' }).click()

  anthropic.requests.length = 0
  await addKeyConnection(page, { kind: 'anthropic', name: ANTHROPIC, key: FIXTURE_KEY })
  await textWhen(async () => (await noticeOf(page).textContent()) ?? '', /Connected Work Anthropic\. Its key is kept and is not shown again\./)
  await rowOf(page, ANTHROPIC).waitFor()
  const row = await rowOf(page, ANTHROPIC).textContent()
  expect(row).toContain('Anthropic')
  expect(row).toContain('Per request')
  expect(row).toContain('Connected')
  expect(row).toContain('Claude Fixture')
  expect(row).toContain('No calls today')
  expect(await page.locator('.models .empty-state').isVisible(), 'the words for no connection are gone once there is one').toBe(false)
  expect(anthropic.requests.at(-1)?.headers['x-api-key'], 'the service was asked with the key').toBe(FIXTURE_KEY)

  expect(await page.content(), 'the key is nowhere in the page').not.toContain(FIXTURE_KEY)
  expect(await pageText()).not.toContain(FIXTURE_KEY)
  expect(await page.locator('input[type=password]').count(), 'the sheet and its field are gone').toBe(0)
  const profile = profileOf(run.app)
  for (const file of ['model-connections.json', 'model-credentials.json', 'model-calls.json'] as const) expect(profileFile(profile, file), file).not.toContain(FIXTURE_KEY)
  expect(profileFile(profile, 'model-credentials.json'), 'the key is kept at all').not.toBe('')
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-connects-a-server-on-this-computer-directly] the sheet of a server says it is reached directly, refuses an address that is neither this computer nor a home network before asking it anything, and connects one on loopback with no key and no charge', async () => {
  const sheet = await openSheet(page, 'Add a server on this computer')
  expect(await sheet.textContent()).toMatch(/directly/)
  expect(await sheet.locator('[aria-label="Address of the server"]').isVisible(), 'a server is asked for its address').toBe(true)
  await sheet.locator('button', { hasText: 'Cancel' }).click()

  ollama.requests.length = 0
  await addServerConnection(page, { kind: 'openai-compatible', name: 'Far away', address: 'https://api.example.test/v1' })
  const refused = await textWhen(async () => (await sheetOf(page).locator('.sheet-message').textContent()) ?? '', /localhost, 127\.0\.0\.1/)
  expect(refused).toMatch(/home network/)
  expect(await connections()).toHaveLength(1)
  await sheetOf(page).locator('button', { hasText: 'Cancel' }).click()

  await addServerConnection(page, { kind: 'ollama', name: OLLAMA, address: ollama.baseUrl })
  await textWhen(async () => (await noticeOf(page).textContent()) ?? '', /Connected Home Ollama\./)
  await rowOf(page, OLLAMA).waitFor()
  const row = await rowOf(page, OLLAMA).textContent()
  expect(row).toContain('No charge')
  expect(row).toContain('reached directly on this computer or a home network')
  expect(row).toContain('Connected')
  expect(ollama.requests.every((request) => request.method === 'GET' || request.path.endsWith('/api/show')), 'the server was asked for its models and what each model is, and nothing else').toBe(true)
  expect(ollama.requests.at(-1)?.authorization, 'no key was sent').toBeUndefined()
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-moves-a-connection-and-the-next-call-follows] the rows are in the order the base asks, a move up or down changes that order and the page at once, and the next call goes to the connection that is first', async () => {
  await addKeyConnection(page, { kind: 'openai', name: OPENAI, key: FIXTURE_KEY })
  await textWhen(async () => (await noticeOf(page).textContent()) ?? '', /Connected Work OpenAI\./)
  expect(await rowNames(page), 'the rows start in the order they were added').toEqual([ANTHROPIC, OLLAMA, OPENAI])
  await placeAt(ANTHROPIC, 0)
  await placeAt(OPENAI, 1)
  await placeAt(OLLAMA, 2)
  expect(await waitFor(async () => (await rowNames(page)).join('|') === [ANTHROPIC, OPENAI, OLLAMA].join('|')), 'the page follows the order without a reload').toBe(true)
  expect(await rowOf(page, ANTHROPIC).locator('button.model-move.up').isDisabled(), 'the first cannot go up').toBe(true)
  expect(await rowOf(page, OLLAMA).locator('button.model-move.down').isDisabled(), 'the last cannot go down').toBe(true)

  anthropic.requests.length = 0
  openai.requests.length = 0
  await answered()
  expect(anthropic.requests.filter((request) => request.method === 'POST'), 'the first in the order answered').toHaveLength(1)
  expect(openai.requests.filter((request) => request.method === 'POST')).toHaveLength(0)
  await textWhen(async () => await usageOf(ANTHROPIC), /^1 call today, 10 tokens in and 4 out$/)

  await rowOf(page, OPENAI).locator('button.model-move.up').click()
  expect(await waitFor(async () => (await rowNames(page)).join('|') === [OPENAI, ANTHROPIC, OLLAMA].join('|'))).toBe(true)
  expect(await page.locator('.models [aria-live=polite]').textContent()).toBe('Work OpenAI is now first')
  expect((await connections()).map((each) => each.name).sort(), 'moving changes no connection').toEqual([ANTHROPIC, OLLAMA, OPENAI].sort())

  anthropic.requests.length = 0
  openai.requests.length = 0
  await answered()
  expect(openai.requests.filter((request) => request.method === 'POST'), 'the new first answered').toHaveLength(1)
  expect(anthropic.requests.filter((request) => request.method === 'POST')).toHaveLength(0)
  await textWhen(async () => await usageOf(OPENAI), /^1 call today/)

  await rowOf(page, OPENAI).locator('button.model-move.down').click()
  expect(await waitFor(async () => (await rowNames(page)).join('|') === [ANTHROPIC, OPENAI, OLLAMA].join('|'))).toBe(true)
  await rowOf(page, OPENAI).locator('button.model-move.up').click()
  expect(await waitFor(async () => (await rowNames(page)).join('|') === [OPENAI, ANTHROPIC, OLLAMA].join('|'))).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-says-how-a-connection-fails-in-words] a spent balance, a key the service no longer takes and a service that stops answering each read in the words of their kind with the buttons that recover them, and the page shows it without being reloaded', async () => {
  await answered()
  // A spent balance on a connection paid per request: the call walks on, the row says it is asked again with the next call, and there is nothing to bring forward.
  openai.queue('plan-limit')
  await answered()
  const limit = await textWhen(async () => await healthOf(page, OPENAI), /Usage limit reached/)
  expect(limit).toBe('Usage limit reached. Orivon asks again with the next call.')
  expect(await buttonsOf(page, OPENAI)).toEqual(['Remove'])
  openai.requests.length = 0
  await answered()
  expect(openai.requests.filter((request) => request.method === 'POST'), 'the next call asked it again').toHaveLength(1)
  await textWhen(async () => await healthOf(page, OPENAI), /^Connected$/)

  // A key the service no longer takes.
  await placeAt(ANTHROPIC, 0)
  anthropic.queue('auth')
  await answered()
  expect(await textWhen(async () => await healthOf(page, ANTHROPIC), /Needs a new key/)).toBe('Needs a new key: the provider did not accept the sign-in or the key')
  expect(await buttonsOf(page, ANTHROPIC)).toEqual(['Check again', 'Remove'])
  await rowOf(page, ANTHROPIC).locator('button', { hasText: 'Check again' }).click()
  await textWhen(async () => await healthOf(page, ANTHROPIC), /^Connected$/)

  // A service that stops answering after it began.
  anthropic.queue('stream-error')
  openai.requests.length = 0
  const broken = await run.chat(asker, 'script:plain')
  expect(broken.error).toBe('unavailable')
  const failing = await textWhen(async () => await healthOf(page, ANTHROPIC), /^Failing since (?:\d{4}-\d\d-\d\d )?\d\d:\d\d/)
  expect(failing).toMatch(/^Failing since (?:\d{4}-\d\d-\d\d )?\d\d:\d\d: the provider is asked too often or is busy$/)
  expect(openai.requests.filter((request) => request.method === 'POST'), 'an answer that had begun is not repeated elsewhere').toHaveLength(0)
  await rowOf(page, ANTHROPIC).locator('button', { hasText: 'Check again' }).click()
  await textWhen(async () => await healthOf(page, ANTHROPIC), /^Connected$/)
  expect(await pageText()).not.toMatch(/sk-e2e|fixture-small|Bearer/)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-fallback-to-per-request-is-a-setting-that-says-it-may-cost] the setting about calling a connection paid per request when a plan is spent says it can cost money, is off until the person turns it on, and is kept', async () => {
  const box = page.locator('.models-fallback input')
  expect(await box.isChecked()).toBe(false)
  await box.check()
  expect(await waitFor(async () => fallbackOnDisk(profileOf(run.app)))).toBe(true)
  await page.reload()
  await page.waitForSelector('.models .model-row')
  expect(await page.locator('.models-fallback input').isChecked(), 'the setting is read again from the browser').toBe(true)
  await page.locator('.models-fallback input').uncheck()
  expect(await waitFor(async () => !fallbackOnDisk(profileOf(run.app)))).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-connects-the-persons-own-claude-code] the sheet looks for the program and the login before it offers Connect, refuses a login that is an API key in words, and once connected the row says it is the person\'s own Claude Code under their plan and Disconnect takes it away', async () => {
  fixture.configure(API_KEY_LOGIN)
  const sheet = await openSheet(page, 'Connect your Claude Code')
  expect(await sheet.textContent()).toMatch(/under your plan/)
  const refused = await textWhen(async () => (await sheet.locator('.claude-found').textContent()) ?? '', /API key/)
  expect(refused).toMatch(/API key/)
  expect(await sheet.locator('button.primary', { hasText: 'Connect' }).isDisabled()).toBe(true)

  fixture.configure(MAX_PLAN)
  await sheet.locator('button', { hasText: 'Check again' }).click()
  await textWhen(async () => (await sheet.locator('.claude-found').textContent()) ?? '', /^Found Claude Code .* signed in with your Max plan\.$/)
  expect(await sheet.locator('button.primary', { hasText: 'Connect' }).isDisabled()).toBe(false)
  await sheet.locator('button.primary', { hasText: 'Connect' }).click()
  await textWhen(async () => (await noticeOf(page).textContent()) ?? '', /Connected your Claude Code\./)
  await rowOf(page, 'Claude Code').waitFor()
  const row = await rowOf(page, 'Claude Code').textContent()
  expect(row).toMatch(/Your Claude Code · Subscription · version /)
  expect(row).toContain('Connected')
  expect(await buttonsOf(page, 'Claude Code')).toEqual(['Disconnect'])
  expect(await page.locator('.models-add button', { hasText: 'Connect your Claude Code' }).count(), 'it is connected once').toBe(0)
  expect(await pageText()).not.toMatch(/person@example\.test|org-1|claude-code-fixture/)

  // A spent plan is left alone until it is asked again: the row says when, never when the limit lifts, and Try again now brings the next call forward.
  const first = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', `builtin:${CLAUDE_CODE_ID}`, 'LLM_0_1', 0)
  expect(first.ok, JSON.stringify(first)).toBe(true)
  expect(await waitFor(async () => (await rowNames(page))[0] === 'Claude Code')).toBe(true)
  expect((await run.chat(asker, 'script:plan-limit')).final?.stopReason, 'the call walked on to the next connection').toBe('end')
  const spent = await textWhen(async () => await healthOf(page, 'Claude Code'), /Usage limit reached/)
  expect(spent).toMatch(/^Usage limit reached\. Orivon does not know when it lifts and asks again at (?:\d{4}-\d\d-\d\d )?\d\d:\d\d\.$/)
  expect(await buttonsOf(page, 'Claude Code')).toEqual(['Try again now', 'Disconnect'])
  await rowOf(page, 'Claude Code').locator('button', { hasText: 'Try again now' }).click()
  await textWhen(async () => await healthOf(page, 'Claude Code'), /^Usage limit reached\. Orivon asks again with the next call\.$/)
  expect(await buttonsOf(page, 'Claude Code')).toEqual(['Disconnect'])
  await answered()
  await textWhen(async () => await healthOf(page, 'Claude Code'), /^Connected$/)

  await rowOf(page, 'Claude Code').locator('button', { hasText: 'Disconnect' }).click()
  expect(await rowOf(page, 'Claude Code').locator('.model-ask').textContent()).toMatch(/Your Claude Code itself is not touched/)
  await rowOf(page, 'Claude Code').locator('.model-ask button.armed').click()
  expect(await waitFor(async () => await rowOf(page, 'Claude Code').count() === 0)).toBe(true)
  expect(await page.locator('.models-add button', { hasText: 'Connect your Claude Code' }).count()).toBe(1)
}, QA_TEST_TIMEOUT_MS)

/** The choice kept for a connection, as main holds it. */
const choiceOf = async (id: string): Promise<{ model: string | null, effort: string | null, modelListed: boolean, effortListed: boolean }> => (await rowListed(page, id)).choice
/** The last call the Anthropic fixture answered, as the service was sent it. */
const lastSent = (): { model: string, output_config?: { effort: string } } => JSON.parse(anthropic.requests.filter((request) => request.method === 'POST').at(-1)?.body ?? '{}') as { model: string, output_config?: { effort: string } }

it('[app:models-page-chooses-a-model-and-an-effort-for-an-api-key] a connected key lists the models its service lists under Default, draws the effort only while the model that runs takes one, and what the person picks is kept and is what the next call that names no model is sent with', async () => {
  const id = await idOf(ANTHROPIC)
  await placeAt(ANTHROPIC, 0)
  const model = modelSelectOf(page, ANTHROPIC)
  await model.waitFor()
  expect(await optionsOf(model), 'Default first, and the model it stands for').toEqual(['Default (Claude Fixture)', 'Claude Fixture', 'Claude Sonnet 5.5', 'Claude Opus 4.8'])
  expect(await shownIn(model)).toBe('Default (Claude Fixture)')
  expect(await effortSelectOf(page, ANTHROPIC).count(), 'the default model takes no effort, so none is drawn').toBe(0)
  expect(await rowOf(page, ANTHROPIC).locator('.model-choice-detect').count(), 'only the person\'s own Claude Code can be asked again').toBe(0)
  expect(await choiceNotes(page, ANTHROPIC), 'a service gives no description').toEqual([])

  await model.focus()
  await model.selectOption({ label: 'Claude Sonnet 5.5' })
  await effortSelectOf(page, ANTHROPIC).waitFor()
  expect(await optionsOf(effortSelectOf(page, ANTHROPIC))).toEqual(LEVELS)
  expect(await shownIn(effortSelectOf(page, ANTHROPIC))).toBe('Model’s default')
  expect(await choiceNotes(page, ANTHROPIC)).toEqual(['A higher effort thinks longer and uses more of the plan or key.'])
  expect(await choiceOf(id)).toMatchObject({ model: THINKS, effort: null })
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['focus']), 'the keyboard is still on the select that was changed').toMatch(/:model$/)

  await effortSelectOf(page, ANTHROPIC).selectOption({ label: 'Max' })
  expect(await waitFor(async () => (await choiceOf(id)).effort === 'max'), 'the effort is kept').toBe(true)
  expect(await shownIn(effortSelectOf(page, ANTHROPIC))).toBe('Max')
  expect(profileFile(profileOf(run.app), 'model-connections.json'), 'with the connection').toMatch(/"effort":\s*"max"/)
  anthropic.requests.length = 0
  await answered()
  expect(lastSent(), 'the next call that names no model is the chosen model at the chosen effort').toMatchObject({ model: THINKS, output_config: { effort: 'max' } })

  await model.selectOption({ label: 'Claude Fixture' })
  expect(await waitFor(async () => (await effortSelectOf(page, ANTHROPIC).count()) === 0), 'a model that takes no effort has no effort select').toBe(true)
  expect(await choiceOf(id), 'and its effort is dropped, not kept for later').toMatchObject({ model: PLAIN, effort: null })
  anthropic.requests.length = 0
  await answered()
  expect(lastSent().output_config, 'it is sent none').toBeUndefined()

  // A key on a keyboard: a letter typed on the closed select steps to the next model that starts with it, each is kept, and the keyboard stays where it was. The
  // arrow keys step the same way on every system but macOS, where ArrowDown on a closed select opens its popup and changes nothing until a row is picked from it.
  // The select is drawn again after each choice, so each press is a fresh type-ahead: from Claude Fixture, "c" goes to Claude Sonnet 5.5 and then to Claude Opus 4.8.
  await model.focus()
  await page.keyboard.press('c')
  expect(await waitFor(async () => (await choiceOf(id)).model === THINKS)).toBe(true)
  await page.keyboard.press('c')
  expect(await waitFor(async () => (await choiceOf(id)).model === OPUS)).toBe(true)
  expect(await waitFor(async () => (await shownIn(modelSelectOf(page, ANTHROPIC))) === 'Claude Opus 4.8')).toBe(true)
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['focus'])).toMatch(/:model$/)
  await modelSelectOf(page, ANTHROPIC).selectOption({ label: 'Default (Claude Fixture)' })
  expect(await waitFor(async () => (await choiceOf(id)).model === null), 'Default returns the choice to none').toBe(true)
  expect(await effortSelectOf(page, ANTHROPIC).count()).toBe(0)
  const kept = (JSON.parse(profileFile(profileOf(run.app), 'model-connections.json')) as { connections: Array<{ id: string, model?: string, effort?: string }> }).connections.find((each) => each.id === id)
  expect(kept?.model, 'nothing of the choice is kept').toBeUndefined()
  expect(kept?.effort).toBeUndefined()
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-shows-what-main-refused-beside-the-choice] a choice main refuses is not kept, the select goes back to what main holds, and the words main fixed are said beside the controls until the next choice', async () => {
  const id = await idOf(ANTHROPIC)
  const model = modelSelectOf(page, ANTHROPIC)
  await model.waitFor()
  // A page sends only what its selects offer, so a model that is not on the list is put there by hand, as a page out of date with its service would send one.
  await model.evaluate((select: HTMLSelectElement) => {
    select.append(new Option('Ghost', 'gpt-ghost'))
    select.value = 'gpt-ghost'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(await textWhen(async () => await refusalOf(page, ANTHROPIC), /not on the connection/)).toBe('That model is not on the connection\'s list.')
  expect(await optionsOf(modelSelectOf(page, ANTHROPIC)), 'the select is drawn again from what main holds').not.toContain('Ghost')
  expect(await shownIn(modelSelectOf(page, ANTHROPIC))).toBe('Default (Claude Fixture)')
  expect(await choiceOf(id)).toMatchObject({ model: null })
  expect(await modelSelectOf(page, ANTHROPIC).getAttribute('aria-describedby'), 'the words are tied to the control').toMatch(/-refusal$/)
  expect((await noticeOf(page).textContent()) ?? '', 'it is said beside the control, not in the banner of the page').not.toMatch(/not on the connection/)

  await modelSelectOf(page, ANTHROPIC).selectOption({ label: 'Claude Sonnet 5.5' })
  expect(await waitFor(async () => (await refusalOf(page, ANTHROPIC)) === ''), 'the next choice that is kept clears it').toBe(true)
  await modelSelectOf(page, ANTHROPIC).selectOption({ label: 'Default (Claude Fixture)' })
  expect(await waitFor(async () => (await choiceOf(id)).model === null)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-chooses-the-model-and-effort-of-the-persons-claude-code] the models the person\'s Claude Code lists are the options with the program\'s own description under the one shown, the effort offers the levels of the model that runs, what is picked is the --model and --effort the next call that names none starts it with, Detect again asks the program again, and a model it stops listing is said to be gone', async () => {
  fixture.configure(MAX_PLAN, { models: RECORDED_MODELS })
  fixture.forget()
  const sheet = await openSheet(page, 'Connect your Claude Code')
  await textWhen(async () => (await sheet.locator('.claude-found').textContent()) ?? '', /^Found Claude Code/)
  await sheet.locator('button.primary', { hasText: 'Connect' }).click()
  await rowOf(page, 'Claude Code').waitFor()
  const first = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', `builtin:${CLAUDE_CODE_ID}`, 'LLM_0_1', 0)
  expect(first.ok, JSON.stringify(first)).toBe(true)

  const model = modelSelectOf(page, 'Claude Code')
  expect(await waitFor(async () => (await optionsOf(model)).length === 14), 'the page is told again when the program has answered').toBe(true)
  const offered = await optionsOf(model)
  expect(offered.slice(0, 4), 'Default is the program\'s own, once').toEqual(['Default (recommended)', 'Opus 5.5', 'Fable 5.2', 'Sonnet 5.5'])
  expect(offered.filter((label) => /^Default/.test(label))).toHaveLength(1)
  expect(await choiceNotes(page, 'Claude Code'), 'the description of the model that runs, then the help of the effort').toEqual(['Opus 5.5 · Best for everyday, complex tasks', 'A higher effort thinks longer and uses more of the plan or key.'])
  expect(await optionsOf(effortSelectOf(page, 'Claude Code'))).toEqual(LEVELS)
  expect(fixture.asks(), 'opening the page asked the program once').toHaveLength(1)

  await model.selectOption({ label: 'Opus 4.6' })
  expect(await waitFor(async () => (await choiceNotes(page, 'Claude Code'))[0] === 'Best for everyday, complex tasks'), 'the description is the one of the model picked').toBe(true)
  expect(await optionsOf(effortSelectOf(page, 'Claude Code')), 'a model that takes no extra high does not list it').toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Max'])
  await effortSelectOf(page, 'Claude Code').selectOption({ label: 'High' })
  expect(await waitFor(async () => (await choiceOf(CLAUDE_CODE_ID)).effort === 'high')).toBe(true)
  expect(await choiceOf(CLAUDE_CODE_ID)).toMatchObject({ model: 'claude-opus-4-6', effort: 'high', modelListed: true, effortListed: true })
  fixture.forget()
  await run.reset()
  await answered()
  const started = fixture.starts().at(-1)?.args ?? []
  expect(started[started.indexOf('--model') + 1], 'the model picked on the page').toBe('claude-opus-4-6')
  expect(started[started.indexOf('--effort') + 1], 'and its effort').toBe('high')

  await model.selectOption({ label: 'Haiku 4.5' })
  expect(await waitFor(async () => (await effortSelectOf(page, 'Claude Code').count()) === 0), 'a model that takes no effort has no effort select').toBe(true)
  fixture.forget()
  await run.reset()
  await answered()
  expect(fixture.starts().at(-1)?.args, 'and the program is passed none').not.toContain('--effort')

  // Detect again asks the program again: the button waits while it is asked, then the keyboard is back on it.
  await model.selectOption({ label: 'Opus 4.7' })
  expect(await waitFor(async () => (await choiceOf(CLAUDE_CODE_ID)).model === 'claude-opus-4-7')).toBe(true)
  await page.evaluate(() => {
    const seen = { waited: false }
    ;(window as unknown as { __detectSeen: typeof seen }).__detectSeen = seen
    new MutationObserver(() => { if (document.querySelector<HTMLButtonElement>('.model-choice-detect')?.disabled === true) seen.waited = true }).observe(document.body, { subtree: true, childList: true, attributes: true })
  })
  const asked = fixture.asks().length
  fixture.configure(MAX_PLAN, { models: (RECORDED_MODELS as Array<{ value: string }>).filter((each) => each.value !== 'claude-opus-4-7') })
  await rowOf(page, 'Claude Code').locator('button', { hasText: 'Detect again' }).click()
  expect(await waitFor(() => fixture.asks().length === asked + 1), 'the program was asked again').toBe(true)
  expect(await waitFor(async () => (await shownIn(modelSelectOf(page, 'Claude Code'))) === 'No longer offered'), 'a model the program stopped listing is shown as gone, in a place of its own').toBe(true)
  expect(await optionsOf(modelSelectOf(page, 'Claude Code')), 'it is no longer among the models').not.toContain('Opus 4.7')
  expect(await page.evaluate(() => (window as unknown as { __detectSeen: { waited: boolean } }).__detectSeen.waited), 'the button waited for the answer').toBe(true)
  expect(await waitFor(async () => (await rowOf(page, 'Claude Code').locator('.model-choice-detect').isEnabled())), 'and works again').toBe(true)
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['focus']), 'the keyboard is on the button').toBe(`model:${CLAUDE_CODE_ID}:detect`)

  // A choice the program no longer lists is shown as gone, calls use the default, and picking Default clears it.
  const gone = await choiceNotes(page, 'Claude Code')
  expect(gone[0]).toBe('The model you chose is no longer offered, so calls use the default.')
  expect(await shownIn(modelSelectOf(page, 'Claude Code'))).toBe('No longer offered')
  expect(await choiceOf(CLAUDE_CODE_ID)).toMatchObject({ model: 'claude-opus-4-7', modelListed: false })
  fixture.forget()
  await run.reset()
  await answered()
  const fell = fixture.starts().at(-1)?.args ?? []
  expect(fell[fell.indexOf('--model') + 1], 'the call runs the default').toBe('default')
  await modelSelectOf(page, 'Claude Code').selectOption({ label: 'Default (recommended)' })
  expect(await waitFor(async () => (await choiceOf(CLAUDE_CODE_ID)).model === null), 'Default clears it').toBe(true)
  expect(await waitFor(async () => !(await choiceNotes(page, 'Claude Code')).some((line) => /no longer offered/.test(line)))).toBe(true)
  expect(await shownIn(modelSelectOf(page, 'Claude Code'))).toBe('Default (recommended)')

  fixture.configure(MAX_PLAN)
  await rowOf(page, 'Claude Code').locator('button', { hasText: 'Disconnect' }).click()
  await rowOf(page, 'Claude Code').locator('.model-ask button.armed').click()
  expect(await waitFor(async () => await rowOf(page, 'Claude Code').count() === 0)).toBe(true)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:models-page-remove-asks-once-and-takes-the-key-away] Remove says what it drops before it drops anything, keeps the connection when the person keeps it, and when confirmed takes the row, the connection and its key away so the next call is answered by the next one', async () => {
  const ollamaId = await idOf(OLLAMA)
  await rowOf(page, OLLAMA).locator('button', { hasText: 'Remove' }).click()
  const question = await rowOf(page, OLLAMA).locator('.model-ask').textContent()
  expect(question).toMatch(/deletes its address and any key from this computer/)
  expect(question).toMatch(/place in the order/)
  expect(await page.evaluate(() => document.activeElement?.textContent), 'the keyboard is on the safe answer').toBe('Keep it')
  await rowOf(page, OLLAMA).locator('.model-ask button', { hasText: 'Keep it' }).click()
  expect(await rowOf(page, OLLAMA).locator('.model-ask').count()).toBe(0)
  expect(await page.evaluate(() => document.activeElement?.textContent), 'and goes back to the button that asked').toBe('Remove')
  expect(await connections()).toHaveLength(3)

  const anthropicId = await idOf(ANTHROPIC)
  const profile = profileOf(run.app)
  expect(profileFile(profile, 'model-credentials.json')).toContain(anthropicId)
  await rowOf(page, ANTHROPIC).locator('button', { hasText: 'Remove' }).click()
  expect(await rowOf(page, ANTHROPIC).locator('.model-ask').textContent()).toMatch(/deletes its key from this computer/)
  await rowOf(page, ANTHROPIC).locator('.model-ask button.armed').click()
  await textWhen(async () => (await noticeOf(page).textContent()) ?? '', /Removed Work Anthropic\./)
  expect(await rowOf(page, ANTHROPIC).count()).toBe(0)
  expect((await connections()).map((each) => each.name)).not.toContain(ANTHROPIC)
  expect(profileFile(profile, 'model-credentials.json'), 'its key is gone').not.toContain(anthropicId)
  expect(profileFile(profile, 'model-connections.json')).not.toContain(anthropicId)
  const rows = await run.app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string }> } }).__orivonDevIntegrations.entries().map((row) => row.id))
  expect(rows).not.toContain(`builtin:${anthropicId}`)
  expect(rows).toContain(`builtin:${ollamaId}`)

  anthropic.requests.length = 0
  await answered()
  expect(anthropic.requests, 'the removed connection is not asked').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-keeps-connections-and-their-order-across-a-restart] after the browser restarts the page lists the connections that were kept in the order they were left in, each connected, with the setting about who pays as it was and no key in the page', async () => {
  await page.locator('.models-fallback input').check()
  expect(await waitFor(async () => fallbackOnDisk(profileOf(run.app)))).toBe(true)
  const before = await rowNames(page)
  expect(before).toEqual([OPENAI, OLLAMA])
  const profile = profileOf(run.app)
  await closeElectron(run.app, { keepProfile: true })
  run = await launchModels({ env: { ...KEYRING_ENV, ...fixture.env }, args: launchArgs, reuse: profile, rig: run.rig })
  asker = await run.consumer('model-asker')
  page = await openModels(run)
  expect(await rowNames(page)).toEqual(before)
  for (const name of before) expect(await healthOf(page, name)).toBe('Connected')
  expect(await page.locator('.models-fallback input').isChecked()).toBe(true)
  expect(await pageText()).not.toContain(FIXTURE_KEY)

  const callsBefore = Number(/^([\d,]+) calls? today/.exec(await usageOf(OPENAI))?.[1]?.replace(',', '') ?? '0')
  expect(callsBefore, 'the calls it answered before the restart are still counted').toBeGreaterThan(0)
  openai.requests.length = 0
  await answered()
  expect(openai.requests.filter((request) => request.method === 'POST'), 'the kept key still answers, first in the kept order').toHaveLength(1)
  await textWhen(async () => await usageOf(OPENAI), new RegExp(`^${String(callsBefore + 1)} calls today`))
}, QA_TEST_TIMEOUT_MS * 2)

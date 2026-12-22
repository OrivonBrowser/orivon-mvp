// The page of the AI models package in the real shell: the person connects an API key and a server on this computer through its sheets, reads how each connection is doing and what it answered today,
// moves one in the order they are asked, sees a failure in words, chooses a model and an effort, removes one, and finds it all again after a restart. Hosted services are fixtures
// (test/integrations/model-server.ts) that answer at the services' own names; a server of this computer is a fixture on loopback.
//
// What it proves: a key is typed once into a masked field and never drawn or kept in the clear; a server that is not on this computer or a home network is refused in words; the order the page shows is the
// order the connections are asked; a failing key, a spent balance and a service that stops answering each read in the words of their kind with the buttons that recover them; removing asks once and takes the
// key away; connections, their order and the paid switch survive a restart; and the model and effort the person picks on a row are what the next call that names no model runs.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-models-page.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answeringWith } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { startModelServer } from '../../../../test/integrations/model-server.js'
import type { ModelServer } from '../../../../test/integrations/model-server.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { FIXTURE_KEY, KEYRING_ENV, allStored, connectionsPage, placePackageFirst, rows, stored } from './models-package-support.js'

const WRONG_KEY = 'sk-e2e-wrong-0123456789'
const ANTHROPIC = 'Work Anthropic'
const OPENAI = 'Work OpenAI'
const OLLAMA = 'Home Ollama'
const PLAIN = 'claude-sonnet-4-5'
const THINKS = 'claude-sonnet-5-5'
const OPUS = 'claude-opus-4-8'

let dir: string
let run: ModelRun
let page: Page
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let anthropic: ModelServer
let openai: ModelServer
let ollama: ModelServer
let standIns: { dir: string, certificate: { cert: string }, hosts: Record<string, number> }

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-models-page-e2e-'))
  const certificate = selfSigned(dir, ['api.anthropic.com', 'api.openai.com'])
  anthropic = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate, models: [PLAIN, THINKS, OPUS], names: { [THINKS]: 'Claude Sonnet 5.5', [OPUS]: 'Claude Opus 4.8' } })
  openai = await startModelServer({ flavor: 'openai', key: FIXTURE_KEY, tls: certificate })
  ollama = await startModelServer({ flavor: 'ollama' })
  standIns = { dir, certificate, hosts: { 'api.anthropic.com': anthropic.port, 'api.openai.com': openai.port } }
  run = await launchModels({ env: KEYRING_ENV, standIns })
  asker = await run.consumer('model-asker')
  page = await connectionsPage(run.app)
  await placePackageFirst(run.app)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await Promise.all([anthropic, openai, ollama].map(async (server) => { await server?.close().catch(() => {}) }))
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const rowOf = (name: string): Locator => page.locator('.model-row', { hasText: name })
const rowNames = async (): Promise<string[]> => await page.locator('.model-row .model-name').allTextContents()
const sheet = (): Locator => page.locator('.model-sheet')
const notice = async (): Promise<string> => (await page.locator('.models > .banner').textContent()) ?? ''
const healthOf = async (name: string): Promise<string> => (await rowOf(name).locator('.model-health').textContent()) ?? ''
const usageOf = async (name: string): Promise<string> => (await rowOf(name).locator('.model-usage').textContent()) ?? ''
const buttonsOf = async (name: string): Promise<string[]> => await rowOf(name).locator('.model-actions button').allTextContents()
const idOf = async (name: string): Promise<string> => (await rows(page)).find((row) => row.name === name)?.id ?? ''
const choiceOf = async (name: string): Promise<{ model: string | null, effort: string | null }> => (await rows(page)).find((row) => row.name === name)?.choice as { model: string | null, effort: string | null }
const answered = async (): Promise<void> => { expect((await run.chat(asker, 'script:plain')).final?.stopReason).toBe('end') }
const posts = (server: ModelServer): number => server.requests.filter((request) => request.method === 'POST').length
const lastSent = (): { model: string, output_config?: { effort: string } } => JSON.parse(anthropic.requests.filter((request) => request.method === 'POST').at(-1)?.body ?? '{}') as { model: string, output_config?: { effort: string } }
const selectOf = (name: string, which: 'model' | 'effort'): Locator => rowOf(name).locator(`.model-choice select[data-focus$=":${which}"]`)

async function textWhen (read: () => Promise<string>, wanted: RegExp): Promise<string> {
  let seen = ''
  const found = await waitFor(async () => { seen = await read().catch(() => ''); return wanted.test(seen) }, 20_000)
  expect(found, `waiting for ${String(wanted)}, the page read: ${seen}`).toBe(true)
  return seen
}

async function openSheet (button: string): Promise<Locator> {
  await page.locator('.models-add button', { hasText: button }).click()
  await sheet().waitFor()
  return sheet()
}

async function addKey (kind: string, name: string, key: string): Promise<void> {
  const open = await openSheet('Add an API key')
  await open.locator('select').selectOption(kind)
  await open.locator('label.field', { hasText: 'Name' }).locator('input').fill(name)
  await open.locator('input[type=password]').fill(key)
  await open.locator('button.primary').click()
}

async function addServer (kind: string, name: string, address: string): Promise<void> {
  const open = await openSheet('Add a server on this computer')
  await open.locator('select').selectOption(kind)
  await open.locator('label.field', { hasText: 'Name' }).locator('input').fill(name)
  await open.locator('[aria-label="Address of the server"]').fill(address)
  await answeringWith(run.app, 'Allow', open.locator('button.primary').click().then(async () => { await waitFor(async () => /Connected |could not|localhost/.test(`${await notice()}${(await sheet().locator('.sheet-message').textContent().catch(() => '')) ?? ''}`), 20_000) }))
}

const move = async (name: string, direction: 'up' | 'down'): Promise<void> => { await rowOf(name).locator(`button.model-move.${direction}`).click() }
const orderIs = async (names: readonly string[]): Promise<void> => { expect(await waitFor(async () => (await rowNames()).join('|') === names.join('|')), `the order ${names.join(', ')}`).toBe(true) }

it('[app:models-page-starts-empty-and-says-how-to-connect] with no connection the page says none is connected, offers the ways to connect one, and keeps the switch about who pays off', async () => {
  expect(await page.locator('.models .empty-state').textContent()).toContain('No model is connected')
  expect(await page.locator('.model-row').count()).toBe(0)
  expect(await page.locator('.models-add button').allTextContents()).toEqual(expect.arrayContaining(['Add an API key', 'Add a server on this computer', 'Add your ChatGPT plan']))
  expect(await page.locator('.models-fallback input').isChecked()).toBe(false)
  expect(await page.locator('.models-fallback').textContent()).toMatch(/can cost money/)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-connects-an-api-key-and-never-shows-it-again] a key typed in the masked field of the sheet is checked with the service and kept nowhere in the clear: the row says connected, how it is paid and which models it offers, and a key the service refuses is told in words with nothing kept', async () => {
  const open = await openSheet('Add an API key')
  expect(await open.textContent()).toMatch(/never shown again/)
  expect(await open.locator('input[type=password]').count()).toBe(1)
  expect(await open.locator('[aria-label="Address of the server"]').isVisible(), 'a hosted service has its own address: none is asked').toBe(false)
  await open.locator('button', { hasText: 'Cancel' }).click()
  await sheet().waitFor({ state: 'detached' })

  await addKey('anthropic', 'Wrong key', WRONG_KEY)
  await textWhen(async () => (await sheet().locator('.sheet-message').textContent()) ?? '', /could not check it|not accept/)
  expect(await page.locator('.model-row').count(), 'nothing was kept').toBe(0)
  await sheet().locator('button', { hasText: 'Cancel' }).click()

  anthropic.requests.length = 0
  await addKey('anthropic', ANTHROPIC, FIXTURE_KEY)
  await textWhen(notice, /Connected Work Anthropic\. Its key is kept and is not shown again\./)
  await rowOf(ANTHROPIC).waitFor()
  const row = await rowOf(ANTHROPIC).textContent()
  for (const words of ['Anthropic', 'Per request', 'Connected', 'Claude Fixture', 'No calls today']) expect(row).toContain(words)
  expect(await page.locator('.models .empty-state').isVisible()).toBe(false)
  expect(anthropic.requests.at(-1)?.headers['x-api-key'], 'the service was asked with the key').toBe(FIXTURE_KEY)
  expect(await page.content(), 'the key is nowhere in the page').not.toContain(FIXTURE_KEY)
  expect(await page.locator('input[type=password]').count(), 'the sheet and its field are gone').toBe(0)
  expect(await allStored(page)).not.toContain(FIXTURE_KEY)
  expect(await stored(page, `key:${await idOf(ANTHROPIC)}`), 'the key is kept at all').not.toBe('')
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-connects-a-server-on-this-computer-directly] the sheet of a server says it is reached directly, refuses an address that is neither this computer nor a home network before asking it anything, and connects one on loopback with no key and no charge', async () => {
  const open = await openSheet('Add a server on this computer')
  expect(await open.textContent()).toMatch(/directly/)
  expect(await open.locator('[aria-label="Address of the server"]').isVisible()).toBe(true)
  await open.locator('button', { hasText: 'Cancel' }).click()

  await addServer('openai-compatible', 'Far away', 'https://api.example.test/v1')
  expect(await textWhen(async () => (await sheet().locator('.sheet-message').textContent()) ?? '', /localhost, 127\.0\.0\.1/)).toMatch(/home network/)
  expect(await rows(page)).toHaveLength(1)
  await sheet().locator('button', { hasText: 'Cancel' }).click()

  ollama.requests.length = 0
  await addServer('ollama', OLLAMA, ollama.baseUrl)
  await rowOf(OLLAMA).waitFor()
  const row = await rowOf(OLLAMA).textContent()
  expect(row).toContain('No charge')
  expect(row).toContain('Connected')
  expect(ollama.requests.every((request) => request.method === 'GET' || request.path.endsWith('/api/show')), 'the server was asked for its models and what each model is, and nothing else').toBe(true)
  expect(ollama.requests.at(-1)?.authorization, 'no key was sent').toBeUndefined()
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-moves-a-connection-and-the-next-call-follows] the rows are in the order they are asked, a move up or down changes that order and the page at once, and the next call goes to the connection that is first', async () => {
  await addKey('openai', OPENAI, FIXTURE_KEY)
  await rowOf(OPENAI).waitFor()
  await orderIs([ANTHROPIC, OLLAMA, OPENAI])
  await move(OPENAI, 'up')
  await orderIs([ANTHROPIC, OPENAI, OLLAMA])
  expect(await rowOf(ANTHROPIC).locator('button.model-move.up').isDisabled(), 'the first cannot go up').toBe(true)
  expect(await rowOf(OLLAMA).locator('button.model-move.down').isDisabled(), 'the last cannot go down').toBe(true)

  anthropic.requests.length = 0
  openai.requests.length = 0
  await answered()
  expect(posts(anthropic), 'the first in the order answered').toBe(1)
  expect(posts(openai)).toBe(0)
  await textWhen(async () => await usageOf(ANTHROPIC), /^1 call today, 10 tokens in and 4 out$/)

  await move(OPENAI, 'up')
  await orderIs([OPENAI, ANTHROPIC, OLLAMA])
  anthropic.requests.length = 0
  openai.requests.length = 0
  await answered()
  expect(posts(openai), 'the new first answered').toBe(1)
  expect(posts(anthropic)).toBe(0)
  await move(OPENAI, 'down')
  await orderIs([ANTHROPIC, OPENAI, OLLAMA])
  await move(OPENAI, 'up')
  await orderIs([OPENAI, ANTHROPIC, OLLAMA])
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-says-how-a-connection-fails-in-words] a spent balance, a key the service no longer takes and a service that stops answering each read in the words of their kind with the buttons that recover them, and the page shows it without being reloaded', async () => {
  openai.queue('plan-limit')
  await answered()
  expect(await textWhen(async () => await healthOf(OPENAI), /Usage limit reached/)).toBe('Usage limit reached. Orivon asks again with the next call.')
  expect(await buttonsOf(OPENAI)).toEqual(['Turn off', 'Remove'])
  await answered()
  await textWhen(async () => await healthOf(OPENAI), /^Connected$/)

  await move(ANTHROPIC, 'up')
  await orderIs([ANTHROPIC, OPENAI, OLLAMA])
  anthropic.queue('auth')
  await answered()
  expect(await textWhen(async () => await healthOf(ANTHROPIC), /Needs a new key/)).toBe('Needs a new key: the provider did not accept the sign-in or the key')
  await rowOf(ANTHROPIC).locator('button', { hasText: 'Check again' }).click()
  await textWhen(async () => await healthOf(ANTHROPIC), /^Connected$/)

  anthropic.queue('stream-error')
  openai.requests.length = 0
  expect((await run.chat(asker, 'script:plain')).error).toBe('unavailable')
  expect(await textWhen(async () => await healthOf(ANTHROPIC), /^Failing since /)).toMatch(/^Failing since (?:\d{4}-\d\d-\d\d )?\d\d:\d\d: the provider is asked too often or is busy$/)
  expect(posts(openai), 'an answer that had begun is not repeated elsewhere').toBe(0)
  await rowOf(ANTHROPIC).locator('button', { hasText: 'Check again' }).click()
  await textWhen(async () => await healthOf(ANTHROPIC), /^Connected$/)
  expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/sk-e2e|fixture-small|Bearer/)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-fallback-to-per-request-is-a-setting-that-says-it-may-cost] the switch about calling a connection paid per request when a plan is spent says it can cost money, is off until the person turns it on, and is kept', async () => {
  const box = page.locator('.models-fallback input')
  expect(await box.isChecked()).toBe(false)
  await box.check()
  expect(await waitFor(async () => await stored(page, 'paid') === 'on')).toBe(true)
  await box.uncheck()
  expect(await waitFor(async () => await stored(page, 'paid') !== 'on')).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-chooses-a-model-and-an-effort-for-an-api-key] a connected key lists the models its service lists under Default, draws the effort only while the model that runs takes one, and what the person picks is kept and is what the next call that names no model is sent with', async () => {
  const model = selectOf(ANTHROPIC, 'model')
  await model.waitFor()
  expect(await model.locator('option').allTextContents(), 'Default first, and the model it stands for').toEqual(['Default (Claude Fixture)', 'Claude Fixture', 'Claude Sonnet 5.5', 'Claude Opus 4.8'])
  expect(await selectOf(ANTHROPIC, 'effort').count(), 'the default model takes no effort, so none is drawn').toBe(0)
  await model.focus()
  await model.selectOption({ label: 'Claude Sonnet 5.5' })
  await selectOf(ANTHROPIC, 'effort').waitFor()
  expect(await selectOf(ANTHROPIC, 'effort').locator('option').allTextContents()).toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['focus']), 'the keyboard is still on the select that was changed').toMatch(/:model$/)
  await selectOf(ANTHROPIC, 'effort').selectOption({ label: 'Max' })
  expect(await waitFor(async () => (await choiceOf(ANTHROPIC)).effort === 'max')).toBe(true)
  expect(await stored(page, 'connections'), 'with the connection').toMatch(/"effort":\s*"max"/)
  anthropic.requests.length = 0
  await answered()
  expect(lastSent()).toMatchObject({ model: THINKS, output_config: { effort: 'max' } })

  await model.selectOption({ label: 'Claude Fixture' })
  expect(await waitFor(async () => (await selectOf(ANTHROPIC, 'effort').count()) === 0), 'a model that takes no effort has no effort select').toBe(true)
  expect(await choiceOf(ANTHROPIC), 'and its effort is dropped, not kept for later').toMatchObject({ model: PLAIN, effort: null })
  anthropic.requests.length = 0
  await answered()
  expect(lastSent().output_config).toBeUndefined()
  await selectOf(ANTHROPIC, 'model').selectOption({ label: 'Default (Claude Fixture)' })
  expect(await waitFor(async () => (await choiceOf(ANTHROPIC)).model === null)).toBe(true)
  expect(await stored(page, 'connections')).not.toContain(`"model":"${OPUS}"`)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-shows-what-main-refused-beside-the-choice] a choice the host refuses is not kept, the select goes back to what the host holds, and the words are said beside the controls until the next choice', async () => {
  const model = selectOf(ANTHROPIC, 'model')
  await model.evaluate((select: HTMLSelectElement) => {
    select.append(new Option('Ghost', 'gpt-ghost'))
    select.value = 'gpt-ghost'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(await textWhen(async () => (await rowOf(ANTHROPIC).locator('.model-choice-refusal').textContent()) ?? '', /not on the connection/)).toBe('That model is not on the connection\'s list.')
  expect(await selectOf(ANTHROPIC, 'model').locator('option').allTextContents()).not.toContain('Ghost')
  expect(await choiceOf(ANTHROPIC)).toMatchObject({ model: null })
  await selectOf(ANTHROPIC, 'model').selectOption({ label: 'Claude Sonnet 5.5' })
  expect(await waitFor(async () => (await rowOf(ANTHROPIC).locator('.model-choice-refusal').count()) === 0), 'the next choice that is kept clears it').toBe(true)
  await selectOf(ANTHROPIC, 'model').selectOption({ label: 'Default (Claude Fixture)' })
  expect(await waitFor(async () => (await choiceOf(ANTHROPIC)).model === null)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-remove-asks-once-and-takes-the-key-away] Remove says what it drops before it drops anything, keeps the connection when the person keeps it, and when confirmed takes the row and its key away so the next call is answered by the next one', async () => {
  await rowOf(OLLAMA).locator('button', { hasText: 'Remove' }).click()
  const question = await rowOf(OLLAMA).locator('.model-ask').textContent()
  expect(question).toMatch(/deletes its address and any key from this computer/)
  expect(question).toMatch(/place in the order/)
  expect(await page.evaluate(() => document.activeElement?.textContent), 'the keyboard is on the safe answer').toBe('Keep it')
  await rowOf(OLLAMA).locator('.model-ask button', { hasText: 'Keep it' }).click()
  expect(await rowOf(OLLAMA).locator('.model-ask').count()).toBe(0)
  expect(await rows(page)).toHaveLength(3)

  const id = await idOf(ANTHROPIC)
  await rowOf(ANTHROPIC).locator('button', { hasText: 'Remove' }).click()
  expect(await rowOf(ANTHROPIC).locator('.model-ask').textContent()).toMatch(/deletes its key from this computer/)
  await rowOf(ANTHROPIC).locator('.model-ask button.armed').click()
  await textWhen(notice, /Removed Work Anthropic\./)
  expect(await rowOf(ANTHROPIC).count()).toBe(0)
  expect(await allStored(page), 'its key and description are gone').not.toContain(id)
  anthropic.requests.length = 0
  await answered()
  expect(anthropic.requests, 'the removed connection is not asked').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:models-page-keeps-connections-and-their-order-across-a-restart] after the browser restarts the page lists the connections that were kept in the order they were left in, with the switch as it was and no key in the page', async () => {
  await page.locator('.models-fallback input').check()
  expect(await waitFor(async () => await stored(page, 'paid') === 'on')).toBe(true)
  const before = await rowNames()
  expect(before).toEqual([OPENAI, OLLAMA])
  const profile = profileOf(run.app)
  await closeElectron(run.app, { keepProfile: true })
  run = await launchModels({ env: KEYRING_ENV, standIns, reuse: profile, rig: run.rig })
  asker = await run.consumer('model-asker')
  page = await connectionsPage(run.app)
  await orderIs(before)
  for (const name of before) expect(await healthOf(name)).toBe('Connected')
  expect(await page.locator('.models-fallback input').isChecked()).toBe(true)
  expect(await page.content()).not.toContain(FIXTURE_KEY)
  openai.requests.length = 0
  await answered()
  expect(posts(openai), 'the kept key still answers, first in the kept order').toBe(1)
}, QA_TEST_TIMEOUT_MS * 2)

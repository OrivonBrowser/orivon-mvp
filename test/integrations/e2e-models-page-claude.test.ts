// The person's Claude Code on the Models page of orivon://settings/integrations, in the real shell: the sheet that connects it, its row, what a spent plan says and how it is asked again, and the choice of a model
// and an effort. The program is the fixture of test/integrations/claude-code-fixture.mjs; a scripted model of a site's integration answers after it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-models-page-claude.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { CLAUDE_CODE_ID } from '../../src/main/standards/claude-code/limits.js'
import { API_KEY_LOGIN, MAX_PLAN, RECORDED_MODELS, fixtureFiles } from './claude-code-support.js'
import type { FixtureFiles } from './claude-code-support.js'
import { seam } from './install-seam-support.js'
import { launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { buttonsOf, choiceNotes, effortSelectOf, healthOf, modelSelectOf, noticeOf, openModels, openSheet, optionsOf, rowListed, rowNames, rowOf, shownIn, textWhen } from './models-page-support.js'

const LEVELS = ['Model’s default', 'Low', 'Medium', 'High', 'Extra high', 'Max']

let dir: string
let fixture: FixtureFiles
let run: ModelRun
let page: Page
let asker: Awaited<ReturnType<ModelRun['consumer']>>

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-models-page-claude-e2e-'))
  fixture = fixtureFiles(dir)
  run = await launchModels({ env: { ...fixture.env } })
  asker = await run.consumer('model-asker')
  page = await openModels(run)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const pageText = async (): Promise<string> => await page.evaluate(() => document.body.innerText)
const answered = async (): Promise<void> => { expect((await run.chat(asker, 'script:plain')).final?.stopReason).toBe('end') }
/** The choice kept for a connection, as main holds it. */
const choiceOf = async (id: string): Promise<{ model: string | null, effort: string | null, modelListed: boolean, effortListed: boolean }> => (await rowListed(page, id)).choice

it('[app:models-page-starts-empty-and-says-how-to-connect-claude] with no connection the page says none is connected, offers to connect Claude Code, and names the rows of other integrations that also answer', async () => {
  expect(await page.locator('.models .empty-state').textContent()).toContain('No model is connected')
  expect(await page.locator('.model-row').count()).toBe(0)
  expect(await page.locator('.models-add button').allTextContents()).toEqual(['Connect your Claude Code'])
  expect(await page.locator('.models-others').textContent()).toMatch(/more integrations also answer/)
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
  expect((await run.chat(asker, 'script:plan-limit')).error, 'with a provider that does not say how it is paid next, the call ends').toBe('unavailable')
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
  expect(await choiceNotes(page, 'Claude Code'), 'the description of the model that runs, then the help of the effort').toEqual(['Opus 5.5 · Best for everyday, complex tasks', 'A higher effort thinks longer and uses more of the plan.'])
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


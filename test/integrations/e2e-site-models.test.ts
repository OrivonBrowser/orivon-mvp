// The models a Web3site is offered, in the real shell. The person connects an API key (a fixture behind the name the browser has for the service) and their own
// Claude Code (the fixture program of test/integrations/claude-code-fixture.mjs); both offer the same model. A site granted LLM_0_1 calls `models()` and `respond`
// from its page: it is offered one entry per model under the browser's own id, a call is answered by the connection first in the person's order, and neither the
// list, an answer nor a refusal says which connection that was or how it is paid for. An integration the person installed keeps the ids its connection lists.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-models.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ModelEntry } from '../../src/main/standards/model-providers/model-types.js'
import { CLAUDE_CODE_ID } from '../../src/main/standards/claude-code/limits.js'
import { selfSigned } from '../support/self-signed.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answeringWith } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { claudeHook, fixtureFiles } from './claude-code-support.js'
import type { FixtureFiles } from './claude-code-support.js'
import { openSite } from './code-support.js'
import { seam } from './install-seam-support.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection } from './model-provider-support.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { ASK_CODE, MODEL_CODE, launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { buttonsOf, healthOf, openModels, rowNames, rowOf, textWhen } from './models-page-support.js'
import { FORBIDDEN_WORDS, asking, besideText, siteRespond, textOf } from './site-models-support.js'
import { callCode } from './use-support.js'

/** The model both connections offer: the catalogue's id, which the API key lists as it is and the plan's program takes as its alias `sonnet`. */
const SHARED = 'claude-sonnet-5-5'
const BUDGET = 20_000
const KEY_NAME = 'Work Anthropic'
const PLAN_NAME = 'Claude Code'
const OPAQUE = /^m-[0-9a-f]{24}$/

let dir: string
let fixture: FixtureFiles
let anthropic: ModelServer
let run: ModelRun
let askers = 0
let site: Awaited<ReturnType<typeof openSite>>
let models: Page

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-site-models-e2e-'))
  fixture = fixtureFiles(dir)
  const certificate = selfSigned(dir, ['api.anthropic.com'])
  anthropic = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate, models: [SHARED] })
  const rules = [`MAP api.anthropic.com 127.0.0.1:${String(anthropic.port)}`, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1']
  run = await launchModels({ env: { ...KEYRING_ENV, ...fixture.env }, args: [`--host-resolver-rules=${rules.join(', ')}`, `--ignore-certificate-errors-spki-list=${certificate.spki}`] })
  const key = await addConnection(run.app, { kind: 'anthropic', name: KEY_NAME }, FIXTURE_KEY)
  const connected = await claudeHook<{ ok: boolean }>(run.app, 'connect')
  if (!connected.ok) throw new Error(`the Claude Code fixture was not connected: ${JSON.stringify(connected)}`)
  for (const [row, index] of [[`builtin:${key.id}`, 0], [`builtin:${CLAUDE_CODE_ID}`, 1]] as const) {
    const placed = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', row, 'LLM_0_1', index)
    if (!placed.ok) throw new Error(`${row} was not placed: ${JSON.stringify(placed)}`)
  }
  site = await openSite(run.app, run.chrome, 'model-site', [{ code: MODEL_CODE, groups: ['respond'], budgets: { respond: BUDGET } }])
}, 300_000)

afterAll(async () => {
  await site?.site.close().catch(() => {})
  await run?.close().catch(() => {})
  await anthropic?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const posts = (): number => anthropic.requests.filter((request) => request.method === 'POST').length
const started = (): number => fixture.starts().length
const listed = async (): Promise<ModelEntry[]> => (await callCode(site.site, site.view, MODEL_CODE, 'models', []) as { value: ModelEntry[] }).value
const ask = async (prompt = 'script:plain', model: string | undefined = SHARED): ReturnType<typeof siteRespond> => await siteRespond(site.site, site.view, asking(prompt, model))
/** The page of the site in the tab in front again: a page opened after it, an integration's or the Models page, took the tab. */
const backOnSite = async (): Promise<void> => { site = { ...site, view: await visit(run.app, run.chrome, `${site.site.origin}/`) } }
/** The ids an integration of the person's reads from `models()`, called from a site of its own; the site of the spec is in front again after. */
async function idsOfAsker (): Promise<string[]> {
  askers += 1
  const asker = await run.consumer(`model-asker-${String(askers)}`)
  const answered = JSON.parse((await callCode(asker.site, asker.view, ASK_CODE, 'describeModels', []) as { value: string }).value) as ModelEntry[]
  await backOnSite()
  return answered.map((model) => model.id)
}

it('[app:llm-0-1-site-is-offered-the-browsers-model-ids] a site granted LLM_0_1 reads one entry for a model that two connections offer, under the id of the browser\'s catalogue and the least limits of the two, an id of its own and no model name for a model the catalogue does not know, and none of the ids a connection lists', async () => {
  const entries = await listed()
  expect(entries.filter((entry) => entry.id === SHARED), 'one entry, though two connections offer it').toEqual([{ id: SHARED, name: 'Claude Sonnet 5.5', contextTokens: 200_000, outputTokens: 32_000, tools: true, images: true }])
  const ids = entries.map((entry) => entry.id)
  expect(new Set(ids).size, 'every id once').toBe(ids.length)
  for (const raw of ['sonnet', 'opus', 'haiku', 'scripted-small', 'scripted-large']) expect(ids, `${raw} is the id a connection lists, not the browser's`).not.toContain(raw)
  const unknown = entries.filter((entry) => !/^claude-/.test(entry.id))
  expect(unknown.length, 'the two scripted models of the two integrations that answer').toBe(4)
  for (const entry of unknown) {
    expect(entry.id).toMatch(OPAQUE)
    expect(entry.name, 'a name that says what it can do and nothing else').toMatch(/^Chat model( with (tools|images|tools and images))?$/)
  }
  expect(JSON.stringify(entries)).not.toMatch(/scripted|fixture|Work Anthropic|Claude Code/i)
  expect(await listed(), 'the same site reads the same list again').toEqual(entries)
}, QA_TEST_TIMEOUT_MS)

it('[app:llm-0-1-integration-keeps-the-ids-of-its-connection] an integration the person installed is answered by the connection first in the order with the ids that connection lists, not the browser\'s', async () => {
  expect(await idsOfAsker()).toEqual([SHARED])
}, QA_TEST_TIMEOUT_MS)

it('[app:llm-0-1-site-call-follows-the-persons-order] a site\'s respond is answered by the first connection in the order and, after the person moves the other first on the Models page, by the other, and the site reads the same besides the text', async () => {
  anthropic.requests.length = 0
  fixture.forget()
  const first = await ask()
  expect(first.error).toBeNull()
  expect(first.final).toMatchObject({ stopReason: 'end' })
  expect(textOf(first)).toBe('Hello, world')
  expect(posts(), 'the API key answered').toBe(1)
  expect(started(), 'the program was not asked').toBe(0)
  expect(anthropic.requests.at(-1)?.model, 'it was asked by the id it lists').toBe(SHARED)

  models = await openModels(run)
  expect(await rowNames(models)).toEqual([KEY_NAME, PLAN_NAME])
  await rowOf(models, PLAN_NAME).locator('button.model-move.up').click()
  expect(await waitFor(async () => (await rowNames(models)).join('|') === [PLAN_NAME, KEY_NAME].join('|'))).toBe(true)
  await backOnSite()

  anthropic.requests.length = 0
  fixture.forget()
  const second = await ask()
  expect(second.error).toBeNull()
  expect(textOf(second)).toBe('Hello, world')
  expect(posts(), 'the API key was not asked').toBe(0)
  expect(started(), 'the program answered').toBeGreaterThan(0)
  expect(fixture.starts().at(-1)?.args, 'and was asked for its own name for the model').toEqual(expect.arrayContaining(['--model', 'sonnet']))
  expect(besideText(second), 'every byte the site reads beside the text').toBe(besideText(first))
  expect(await idsOfAsker(), 'the integration now reads the ids of the first connection').toEqual(['sonnet', 'opus', 'haiku'])
}, QA_TEST_TIMEOUT_MS)

const REFUSED = { code: 'unavailable', message: 'no provider can answer this call now' }
const nothing = { items: [], final: null }

it('[app:llm-0-1-site-refusals-name-no-provider] a plan\'s usage limit, a model nobody offers and an id that only a connection knows each reach the site as the code of the refusal and words that name no service, plan, program, key or computer, and a spent plan is not replaced by a connection paid per request', async () => {
  anthropic.requests.length = 0
  const spent = await ask('script:plan-limit')
  expect(spent).toEqual({ ...nothing, error: REFUSED })
  expect(posts(), 'the person did not allow a connection paid per request to take over a plan that is spent').toBe(0)

  const gone = await ask('script:plain', 'no-such-model-1')
  expect(gone).toEqual({ ...nothing, error: REFUSED })
  const named = await ask('script:plain', 'sonnet')
  expect(named, 'the name a connection takes for a model is not a model the site was offered').toEqual({ ...nothing, error: REFUSED })
  expect(posts()).toBe(0)
  for (const answer of [spent, gone, named]) expect(JSON.stringify(answer.error)).not.toMatch(FORBIDDEN_WORDS)
  const choosing = await siteRespond(site.site, site.view, { ...asking('script:plain', SHARED), provider: 'builtin:anything' })
  expect(choosing, 'the request of the code has no field that names a connection').toEqual({ ...nothing, error: { code: 'invalid', message: 'respond: request.provider: not a field of this object' } })

  fixture.forget()
  expect(await ask(), 'a plan that is spent rests: the next call is refused in the same words').toEqual({ ...nothing, error: REFUSED })
  expect(started(), 'and the program is not started for it').toBe(0)
  expect(posts(), 'nor a connection paid per request asked in its place').toBe(0)
  await claudeHook<void>(run.app, 'resume')
  expect(textOf(await ask()), 'the plan is asked again once the person asks').toBe('Hello, world')
  expect(started()).toBeGreaterThan(0)
}, QA_TEST_TIMEOUT_MS)

it('a plan that has to be signed in again reaches the site as the same words as every other refusal, while the Models page tells the person what to do', async () => {
  const signedOut = await ask('script:signed-out')
  expect(signedOut).toEqual({ ...nothing, error: REFUSED })
  expect(JSON.stringify(signedOut.error)).not.toMatch(FORBIDDEN_WORDS)
  models = await openModels(run)
  expect(await healthOf(models, PLAN_NAME)).toBe('Needs sign-in: the provider did not accept the sign-in or the key')
  expect(await buttonsOf(models, PLAN_NAME)).toEqual(['Check again', 'Disconnect'])
  await rowOf(models, PLAN_NAME).locator('button', { hasText: 'Check again' }).click()
  await textWhen(async () => await healthOf(models, PLAN_NAME), /^Connected$/)
  await backOnSite()
}, QA_TEST_TIMEOUT_MS)

it('[app:llm-0-1-site-budget-spent-reaches-it-as-limit] a site whose daily budget is spent is refused with the code limit and words that name no connection, and the refused call reaches none', async () => {
  const poor = await openSite(run.app, run.chrome, 'model-poor', [{ code: MODEL_CODE, groups: ['respond'], budgets: { respond: 3 } }])
  try {
    anthropic.requests.length = 0
    fixture.forget()
    expect(textOf(await siteRespond(poor.site, poor.view, asking('script:plain', SHARED)))).toBe('Hello, world')
    const before = posts() + started()
    const refused = await answeringWith(run.app, 'Keep the limit', siteRespond(poor.site, poor.view, asking('script:plain', SHARED)))
    expect(refused).toEqual({ ...nothing, error: { code: 'limit', message: 'the daily budget for this is spent' } })
    expect(JSON.stringify(refused.error)).not.toMatch(FORBIDDEN_WORDS)
    expect(posts() + started(), 'a refused call reaches no connection').toBe(before)
  } finally {
    await poor.site.close()
  }
  await backOnSite()
}, QA_TEST_TIMEOUT_MS)

it('[app:llm-0-1-site-row-shows-use-against-its-budget] the row of a site in the Web3sites section of Settings shows the tokens its respond used today against its budget, whichever connections answered, and the calls refused for the limit, and none of the connections', async () => {
  const settings = await openSettings(run.app, run.chrome, '/apps')
  const row = await openWeb3site(settings, 'Behaviour model-site')
  const limit = row.locator('li.budget[data-budget="LLM_0_1|respond"]')
  await limit.waitFor()
  expect(await limit.locator('.budget-words').textContent()).toBe('AI model (respond)')
  expect(await limit.locator('.budget-use').textContent(), 'three answers of 14 tokens each: one from the API key and two from the plan').toBe('42 of 20,000 tokens used today')
  expect(await limit.locator('.budget-refused').count(), 'no call of this site was refused for the limit').toBe(0)
  const poorRow = await openWeb3site(settings, 'Behaviour model-poor')
  const spent = poorRow.locator('li.budget[data-budget="LLM_0_1|respond"]')
  expect(await spent.locator('.budget-use').textContent()).toBe('14 of 3 tokens used today')
  expect(await spent.locator('.budget-refused').textContent()).toBe('1 call refused today for the limit')
  expect(await settings.locator('li.w3s-site').allTextContents().then((texts) => texts.join(' '))).not.toMatch(/Work Anthropic|Claude Code|anthropic|subscription/i)
}, QA_TEST_TIMEOUT_MS)

it('[app:llm-0-1-report-counts-the-calls-of-sites] orivon://report states how the calls of sites ended for each kind of connection, in counts, and names no site, model or word', async () => {
  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  let readings: Array<Record<string, unknown>> = []
  expect(await waitFor(async () => {
    const text = await page.locator('#report-preview').textContent() ?? ''
    if (text === '') return false // The report is written a moment after its page shows.
    const report = JSON.parse(text) as { diagnostics?: { models?: Array<Record<string, unknown>> } | null }
    readings = report.diagnostics?.models ?? []
    return readings.length > 0
  })).toBe(true)
  const byKind = Object.fromEntries(readings.map((reading) => [reading['kind'] as string, reading]))
  expect(byKind['anthropic']).toMatchObject({ billing: 'per-request', local: false, siteCalls: { end: 1 } })
  expect(byKind['claude-code']).toMatchObject({ billing: 'subscription', local: true, siteCalls: { end: 3, 'usage-limit': 2, auth: 1 } })
  expect(JSON.stringify(readings), 'counts and fixed words only').not.toMatch(/model-site|model-poor|127\.0\.0\.1|script:|Hello|claude-sonnet|sonnet/)
}, QA_TEST_TIMEOUT_MS)

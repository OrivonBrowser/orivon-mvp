// `LanguageModel` on an ordinary website, from the real shell: the page of a secure origin that no manifest is registered for has the same interface a Web3site has, and the
// question that opens its first session says what a website is: the warning style, words about a page whose code the server chooses, and a second press on both accepting
// buttons. The same question comes through `orivon.use`, a Web3site's is untouched, and the report counts the website's words apart. The scripted models of
// test/apps/integrations/scripted-model/ answer; each site is a loopback origin (a secure context), the website one never registered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-prompt-api-website.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, readQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { askUseTracked, openSite, readRows } from './code-support.js'
import { MODEL_CODE, launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { arm, created, languageModelIn, lm, press, settled, waitInactive } from './prompt-api-support.js'

let run: ModelRun
const servers: AppServer[] = []

beforeAll(async () => {
  run = await launchModels()
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close().catch(() => {}) }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** An ordinary website: a loopback origin that was never registered, opened in the active tab. */
async function website (): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  return { site, view: await visit(run.app, run.chrome, `${site.origin}/`) }
}

/** The tab goes to another origin and comes back: the visit to the site has ended, and the next is a new one. */
async function leaveAndReturn (site: AppServer): Promise<Page> {
  const elsewhere = await startAppServer()
  servers.push(elsewhere)
  await visit(run.app, run.chrome, `${elsewhere.origin}/`)
  return await visit(run.app, run.chrome, `${site.origin}/`)
}

/** Presses the button with this label once, as a person does, and leaves the panel to say whether that was enough. */
async function pressOnce (panel: Page, label: string): Promise<void> {
  await panel.waitForSelector('.q:not(.arming)')
  await panel.locator('.q .q-message').first().hover()
  const button = panel.locator(`.q .btn-row .btn:text-is("${label}")`).first()
  await button.hover()
  await button.click()
}

const WEBSITE_WORDS = 'ordinary website, not a Web3site'

it('[app:prompt-api-website-has-the-interface-in-its-top-frame] an ordinary website\'s page in a secure context has the browser\'s LanguageModel in its top frame, and a frame of that page does not', async () => {
  const { site, view } = await website()
  expect(await languageModelIn(view)).toBe('browser')
  expect(await lm(site, view, 'availability'), 'before a grant it answers the one word, and opens no question').toEqual({ ok: true, value: 'downloadable' })
  expect(await questionGone(run.app)).toBe(true)

  await pageCall(site, view, () => {
    const frame = document.createElement('iframe')
    frame.id = 'child'
    frame.src = '/'
    document.body.appendChild(frame)
    return true
  })
  expect(await waitFor(() => view.frames().some((frame) => frame !== view.mainFrame() && frame.url().startsWith(site.origin)))).toBe(true)
  const child = view.frames().find((frame) => frame !== view.mainFrame() && frame.url().startsWith(site.origin)) as ReturnType<Page['frames']>[number]
  await child.waitForLoadState('load')
  expect(await languageModelIn(child), 'a frame of the page has no more than the engine gives it').not.toBe('browser')
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-website-question-warns] a website\'s first session asks in the warning style, says what a website is, offers the three answers and needs a second press on both that accept; a press once answers nothing', async () => {
  await run.reset()
  const { site, view } = await website()
  expect(await lm(site, view, 'create', { inactive: true }), 'without a click: refused and nothing asked').toMatchObject({ ok: false, name: 'NotAllowedError' })
  expect(await questionGone(run.app)).toBe(true)

  await arm(site, view, {})
  await waitInactive(view)
  await press(view)
  const panel = await waitQuestion(run.app)
  const said = await readQuestion(panel)
  expect(said.warning, 'drawn in the warning style').toBe(true)
  expect(said.message).toContain(WEBSITE_WORDS)
  expect(said.detail).toContain('whatever its server sends')
  expect(said.detail).toContain('send the answers anywhere on the web')
  expect(`${said.message} ${said.detail}`, 'nothing that vouches for a Web3site\'s content').not.toMatch(/\b(safe|trusted|audited|vetted)\b/i)
  expect(said.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
  expect(said.doubleNote).toMatch(/Only this time or Allow on this site twice/)
  expect((await readRows(panel)).map((row) => row.words)).toContain('Use your AI model')
  expect((await panelFits(panel)).fits, 'the longer question still fits the panel').toBe(true)

  await pressOnce(panel, 'Only this time')
  expect(await created(view), 'one press is not an answer: the click is still waiting on the person').toMatchObject({ state: 'pending' })
  expect((await readQuestion(panel)).buttons, 'and the question is still there').toHaveLength(3)

  await answerQuestion(run.app, 'Only this time')
  expect(await settled(view)).toMatchObject({ state: 'done', ok: true })
  expect(await lm(site, view, 'prompt', { input: 'script:plain' })).toEqual({ ok: true, value: 'Hello, world' })
  expect(await noNativeDialogs(run.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:prompt-api-website-grant-lasts-the-visit] Only this time lets the website make sessions without a click for the visit, and the next visit asks again', async () => {
  await run.reset()
  const { site, view } = await website()
  await arm(site, view, {})
  await waitInactive(view)
  await press(view)
  await waitQuestion(run.app)
  await answerQuestion(run.app, 'Only this time')
  expect(await settled(view)).toMatchObject({ state: 'done', ok: true })
  expect(await lm(site, view, 'create', { inactive: true }), 'within the visit a session opens with no click and no question').toEqual({ ok: true, value: true })
  expect(await questionGone(run.app)).toBe(true)

  const next = await leaveAndReturn(site)
  expect(await lm(site, next, 'availability'), 'the next visit holds nothing').toEqual({ ok: true, value: 'downloadable' })
  expect(await lm(site, next, 'create', { inactive: true }), 'and a session needs a click again').toMatchObject({ ok: false, name: 'NotAllowedError' })
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:prompt-api-website-declined-asks-no-model] Not now rejects the website with NotAllowedError, asks no model and ends the asking for the visit', async () => {
  await run.reset()
  const { site, view } = await website()
  await arm(site, view, {})
  await waitInactive(view)
  await press(view)
  const panel = await waitQuestion(run.app)
  expect((await readQuestion(panel)).warning).toBe(true)
  await answerQuestion(run.app, 'Not now')
  const outcome = await settled(view)
  expect(outcome).toMatchObject({ state: 'done', ok: false, name: 'NotAllowedError' })
  expect(outcome.message).not.toMatch(/scripted|claude|anthropic|openai|plan|key/i)
  expect(await lm(site, view, 'create', { inactive: true }), 'asking again with no click does not ask again').toMatchObject({ ok: false, name: 'NotAllowedError' })
  expect((await run.state('a')).requests).toEqual([])
  expect(await questionGone(run.app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-website-use-asks-the-same-question] orivon.use for the model from an ordinary website opens the same warned question as LanguageModel does, and the question for any other code is unchanged', async () => {
  await run.reset()
  const { site, view } = await website()
  const asked = askUseTracked(site, view, [MODEL_CODE])
  const panel = await waitQuestion(run.app)
  const said = await readQuestion(panel)
  expect(said.warning).toBe(true)
  expect(said.message).toContain(WEBSITE_WORDS)
  expect(said.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
  await answerQuestion(run.app, 'Only this time')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: MODEL_CODE }] })

  const other = await website()
  const plain = askUseTracked(other.site, other.view, ['WEB3_SCORE_0_1'])
  const otherPanel = await waitQuestion(run.app)
  const otherSaid = await readQuestion(otherPanel)
  expect(otherSaid.warning, 'a website\'s question for another code has no warning').toBe(false)
  expect(otherSaid.message).not.toContain(WEBSITE_WORDS)
  expect(otherSaid.doubleNote).toBe('')
  await answerQuestion(run.app, 'Not now')
  await plain.outcome
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:prompt-api-web3site-question-is-unchanged] a registered Web3site is asked for the model without the website\'s warning, words or second press', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'prompt-web3site-question')
  try {
    await arm(site, view, {})
    await waitInactive(view)
    await press(view)
    const panel = await waitQuestion(run.app)
    const said = await readQuestion(panel)
    expect(said.warning).toBe(false)
    expect(said.message).not.toContain(WEBSITE_WORDS)
    expect(said.doubleNote).toBe('')
    expect(said.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
    await answerQuestion(run.app, 'Allow on this site')
    expect(await settled(view)).toMatchObject({ state: 'done', ok: true })
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-report-counts-websites-apart] orivon://report counts what websites did through LanguageModel apart from the total, including the refusals, and names no site', async () => {
  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  interface Tally { sessions: number, refused: { declined: number, needsClick: number }, prompts: Record<string, number> }
  let reading: (Tally & { websites: Tally }) | undefined
  let text = ''
  expect(await waitFor(async () => {
    const read = await readReportPreview<{ diagnostics?: { browser?: { promptApi?: typeof reading } } | null }>(page)
    text = read.text
    reading = read.report?.diagnostics?.browser?.promptApi
    return reading !== undefined
  })).toBe(true)
  expect(Object.keys(reading ?? {}).sort()).toEqual(['prompts', 'refused', 'sessions', 'websites'])
  expect(Object.keys(reading?.websites ?? {}).sort()).toEqual(['prompts', 'refused', 'sessions'])
  expect(reading?.websites.sessions, 'the websites\' sessions').toBeGreaterThanOrEqual(2)
  expect(reading?.websites.refused.declined, 'Not now, once').toBeGreaterThanOrEqual(1)
  expect(reading?.websites.refused.needsClick, 'a creation with no click').toBeGreaterThanOrEqual(1)
  expect(reading?.websites.prompts['answered'], 'the scripted answer').toBeGreaterThanOrEqual(1)
  expect(reading?.sessions, 'the Web3site\'s session is in the total and not in the websites\'').toBeGreaterThan(reading?.websites.sessions ?? 0)
  expect(text, 'no site, and nothing asked or answered').not.toMatch(/127\.0\.0\.1|script:plain|Hello, world/)
}, QA_TEST_TIMEOUT_MS)

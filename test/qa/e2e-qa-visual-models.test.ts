// Visual QA of the Models page of orivon://settings/integrations: the page with no connection, with two (one that has answered today), with three that are not
// working (a spent plan, a key the service no longer takes, a server that stopped answering), with the question that asks before Remove, and each
// sheet that connects a model (an API key, a server, the ChatGPT plan and the person's own Claude Code); then the choice of a model and an effort on a
// connected row (the person's Claude Code with the models it lists and an effort chosen, one of them gone, a choice the browser refused, and an API key
// whose model takes no effort and one whose model takes it), each in light and in dark, audited, compared
// with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { selfSigned } from '../support/self-signed.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { MAX_PLAN, RECORDED_MODELS, claudeHook, fixtureFiles } from '../integrations/claude-code-support.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, connectionTo, placeFirst } from '../integrations/model-provider-support.js'
import { startModelServer } from '../integrations/model-server.js'
import type { ModelServer } from '../integrations/model-server.js'
import { seam } from '../integrations/install-seam-support.js'
import { launchModels } from '../integrations/model-support.js'
import type { ModelRun } from '../integrations/model-support.js'
import { CLAUDE_CODE_ID } from '../../src/main/standards/claude-code/limits.js'
import { effortSelectOf, modelSelectOf, openModels, openSheet, optionsOf, refusalOf, rowOf, sheetOf, shownIn, textWhen } from '../integrations/models-page-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** An element's box in window coordinates: the page is a view of the window, so its own coordinates are moved by the view's. */
async function rectOf (app: ElectronApplication, page: Page, selector: string): Promise<Rect> {
  const box = await page.locator(selector).first().boundingBox() as Rect
  const view = await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').startsWith('orivon://settings'))?.getBounds() ?? { x: 0, y: 0 }
  })
  const x = Math.floor(view.x + box.x)
  const y = Math.floor(view.y + box.y)
  return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
}

const GOOD_NAMES = ['Work Anthropic', 'Home Ollama'] as const

for (const scheme of SCHEMES) {
  it(`the Models page says no model is connected, lists two with what they answered today, shows three that are not working in words, asks before Remove, and offers each way to connect (${scheme})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-models-qa-'))
    const fixture = fixtureFiles(dir)
    const certificate = selfSigned(dir, ['api.anthropic.com', 'api.openai.com'])
    const anthropic: ModelServer = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate })
    const openai: ModelServer = await startModelServer({ flavor: 'openai', key: FIXTURE_KEY, tls: certificate })
    const ollama: ModelServer = await startModelServer({ flavor: 'ollama' })
    let run: ModelRun | undefined
    try {
      const maps = [`MAP api.anthropic.com 127.0.0.1:${String(anthropic.port)}`, `MAP api.openai.com 127.0.0.1:${String(openai.port)}`]
      run = await launchModels({
        scheme,
        env: { ...KEYRING_ENV, ...fixture.env },
        args: [`--host-resolver-rules=${[...maps, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1'].join(', ')}`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]
      })
      const running = run
      const asker = await running.consumer('model-asker')
      await runPhase('visual states of the Models page', async (check) => {
        const page = await openModels(running)
        check('the page says no model is connected', await page.locator('.models .empty-state:not([hidden])').isVisible())
        await state(check, running.app, `integration-models-empty-${scheme}`, {
          expected: 'orivon://settings/integrations is open on "Models", the item in the sidebar that is marked as the page shown, under "AI agent". Under the title a line says these are the models that answer when a site or an AI agent asks, in the order listed, top first. Below it a row of outlined buttons: "Add an API key", "Add a server on this computer", "Add your ChatGPT plan" and "Connect your Claude Code". A quiet block holds the bold words "No model is connected" and, under them in grey, a line that says to connect an API key, a server, your plan or your own Claude Code and that nothing leaves the computer until then. Under it a grey line says two more integrations also answer and are listed under Network nodes, then a checkbox, unchecked, with the title "When a plan’s limit is reached, ask a connection paid per request" and grey words that say it can cost money. There is no row. Nothing overlaps, nothing is cut at a side, and the grey text is readable in this colour scheme.',
          action: 'Opened orivon://settings/integrations/models on a fresh profile with two scripted integrations that also answer LLM_0_1.'
        })

        const work = await addConnection(running.app, { kind: 'anthropic', name: GOOD_NAMES[0] }, FIXTURE_KEY)
        const home = await addConnection(running.app, connectionTo(ollama.baseUrl, { kind: 'ollama', name: GOOD_NAMES[1] }), undefined)
        await placeFirst(running.app, home.id)
        await placeFirst(running.app, work.id)
        check('the two connections are listed', await waitFor(async () => await page.locator('.model-row').count() === 2))
        check('the words for no connection are gone', !await page.locator('.models .empty-state').isVisible())
        expect((await running.chat(asker, 'script:plain')).final?.stopReason).toBe('end')
        check('the first connection shows the call it answered', await waitFor(async () => /^1 call today/.test(await rowOf(page, GOOD_NAMES[0]).locator('.model-usage').textContent() ?? '')))
        await state(check, running.app, `integration-models-connections-${scheme}`, {
          expected: 'orivon://settings/integrations/models lists two rows under the buttons, numbered 1 and 2 at the left with a small up chevron and a small down chevron under each number (the up one of row 1 and the down one of row 2 are dimmed). Row 1 has a letter tile and the name "Work Anthropic", under it "Anthropic · Per request" and "Claude Fixture", then "1 call today, 10 tokens in and 4 out"; at the right a green dot with "Connected" and a small "Remove" button. Under each connected row, starting where its name starts, a small grey label "Model" with a bordered select under it that shows "Default (Claude Fixture)" on row 1 and "Default (llama3.2:latest)" on row 2, with a down arrow at its right and no effort select, because neither model takes one. Row 2 has the name "Home Ollama", under it "Ollama · No charge · reached directly on this computer or a home network", its model name, "No calls today", a green dot with "Connected" and "Remove". The grey line about other integrations and the unchecked setting follow. Nothing overlaps, nothing is cut at a side, and the dim text is readable in this colour scheme.',
          action: 'Connected an Anthropic key and an Ollama server through the test hook, put them first in that order, and made one call.'
        })

        const other = await addConnection(running.app, { kind: 'openai', name: 'Work OpenAI' }, FIXTURE_KEY)
        await placeFirst(running.app, other.id)
        openai.queue('plan-limit')
        anthropic.queue('auth')
        ollama.queue('stream-error')
        const broken = await running.chat(asker, 'script:plain')
        expect(broken.error).toBe('unavailable')
        check('the three connections read their own failure', await waitFor(async () => {
          const read = await Promise.all(['Work OpenAI', 'Work Anthropic', 'Home Ollama'].map(async (name) => (await rowOf(page, name).locator('.model-health').textContent()) ?? ''))
          return /Usage limit reached/.test(read[0] ?? '') && /Needs a new key/.test(read[1] ?? '') && /Failing since/.test(read[2] ?? '')
        }))
        await state(check, running.app, `integration-models-failing-${scheme}`, {
          expected: 'orivon://settings/integrations/models lists three rows. Row 1 "Work OpenAI" has an amber dot and "Usage limit reached. Orivon asks again with the next call.", with only the button "Remove". Row 2 "Work Anthropic" has a red dot and "Needs a new key: the provider did not accept the sign-in or the key", with "Check again" and "Remove". Row 3 "Home Ollama" has a red dot and "Failing since" a time and ": the provider could not be reached", with "Check again" and "Remove". Each row also says how many calls it answered today. The health text wraps inside its column, nothing overlaps and nothing is cut at a side. The times are not compared.',
          action: 'Made a call that a spent plan, a refused key and a stopped stream each failed.',
          ignore: [await rectOf(running.app, page, '.model-row:nth-child(1) .model-health'), await rectOf(running.app, page, '.model-row:nth-child(3) .model-health')]
        })

        await rowOf(page, 'Home Ollama').locator('button', { hasText: 'Remove' }).click()
        await rowOf(page, 'Home Ollama').locator('.model-ask').waitFor()
        await state(check, running.app, `integration-models-remove-question-${scheme}`, {
          expected: 'orivon://settings/integrations/models lists three rows, and under the row "Home Ollama" a boxed question says that removing it deletes its address and any key from this computer, its record of calls and its place in the order, and that anything that asked for a model is answered by the next connection. Beside it two buttons: "Keep it" and a red filled "Remove". The row\'s own "Remove" button is gone while the question is open. Nothing overlaps and nothing is cut.',
          action: 'Pressed Remove on the third row.',
          ignore: [await rectOf(running.app, page, '.model-row:nth-child(1) .model-health'), await rectOf(running.app, page, '.model-row:nth-child(3) .model-health')]
        })
        await rowOf(page, 'Home Ollama').locator('.model-ask button', { hasText: 'Keep it' }).click()

        let sheet = await openSheet(page, 'Add an API key')
        await state(check, running.app, `integration-models-key-sheet-${scheme}`, {
          expected: 'orivon://settings/integrations/models shows, under the buttons (the "Add an API key" one filled), a bordered sheet titled "Connect an API key". It says Orivon asks the service for its models with the key before it keeps anything, that the key is encrypted by the system and kept on this computer, never shown again, never given to a site or an AI agent; then that each call is billed to your account by the service. Fields: a "Service" select, a "Name" field, and an "API key" field that shows dots when it has text. Buttons "Cancel" and a filled "Add". Nothing overlaps and nothing is cut.',
          action: 'Pressed Add an API key.'
        })
        await sheet.locator('input[type=password]').fill('sk-visual-not-a-real-key')
        await sheet.locator('select').selectOption('anthropic')
        await sheet.locator('button.primary', { hasText: 'Add' }).click()
        await textWhen(async () => (await sheetOf(page).locator('.sheet-message').textContent()) ?? '', /could not check it/)
        await state(check, running.app, `integration-models-key-refused-${scheme}`, {
          expected: 'The sheet "Connect an API key" is still open and, above its buttons, a line in the error colour reads "Orivon could not check it: the provider did not accept the sign-in or the key." The key field still shows dots and the Name field reads "Anthropic". No row was added: the list above still has the three connections. Nothing overlaps and nothing is cut.',
          action: 'Typed a key the Anthropic fixture refuses and pressed Add.',
          ignore: [await rectOf(running.app, page, '.model-row:nth-child(1) .model-health'), await rectOf(running.app, page, '.model-row:nth-child(3) .model-health')]
        })
        await sheetOf(page).locator('button', { hasText: 'Cancel' }).click()

        sheet = await openSheet(page, 'Add a server on this computer')
        await state(check, running.app, `integration-models-server-sheet-${scheme}`, {
          expected: 'The sheet is titled "Connect a server on this computer". It says Orivon asks this server directly at the address given, from this computer, that the request never goes through the tunnel, and that only localhost, 127.0.0.1 or an address on a home network is accepted; then that Orivon counts nothing to pay for a server of yours. Fields: "Kind of server", "Name", "Address" with a grey hint, and "API key (only if the server asks for one)". Buttons "Cancel" and a filled "Add". Nothing overlaps and nothing is cut.',
          action: 'Pressed Add a server on this computer.',
          ignore: [await rectOf(running.app, page, '.model-row:nth-child(1) .model-health'), await rectOf(running.app, page, '.model-row:nth-child(3) .model-health')]
        })
        await sheet.locator('button', { hasText: 'Cancel' }).click()

        sheet = await openSheet(page, 'Add your ChatGPT plan')
        await textWhen(async () => (await sheet.textContent()) ?? '', /shared|plan/i)
        await state(check, running.app, `integration-models-plan-sheet-${scheme}`, {
          expected: 'The sheet is titled "Connect your ChatGPT plan". It says a tab opens with the sign-in page of the service, that Orivon only sees the address the tab ends on and never the password, and what to do when it does not finish; the service\'s own words follow, including that the plan\'s limit is shared with the person\'s use of ChatGPT and a link to manage usage. Buttons "Cancel" and a filled button "Continue with ChatGPT" (or the words the service fixed for it). Nothing overlaps and nothing is cut.',
          action: 'Pressed Add your ChatGPT plan.',
          ignore: [await rectOf(running.app, page, '.model-row:nth-child(1) .model-health'), await rectOf(running.app, page, '.model-row:nth-child(3) .model-health')]
        })
        await sheet.locator('button', { hasText: 'Cancel' }).click()

        sheet = await openSheet(page, 'Connect your Claude Code')
        await textWhen(async () => (await sheet.locator('.claude-found').textContent()) ?? '', /^Found Claude Code/)
        await state(check, running.app, `integration-models-claude-sheet-${scheme}`, {
          expected: 'The sheet is titled "Connect your own Claude Code". It says Orivon uses your own Claude Code under your plan\'s terms, starts the program you installed and signed in, never reads or keeps its sign-in, and that what it answers counts against your plan\'s limits; a grey paragraph quotes what Anthropic says about plan credentials and that the responsibility is yours. A line reads "Found Claude Code" with a version "signed in with your Max plan." Buttons "Cancel", "Check again" and a filled "Connect" that is enabled. Nothing overlaps and nothing is cut.',
          action: 'Pressed Connect your Claude Code with the fixture program signed in with a Max plan.',
          ignore: [await rectOf(running.app, page, '.model-row:nth-child(1) .model-health'), await rectOf(running.app, page, '.model-row:nth-child(3) .model-health')]
        })
        check('the sheet closes on Cancel', await (async () => { await sheet.locator('button', { hasText: 'Cancel' }).click(); return await sheetOf(page).count() === 0 })())
        check('no key is in the page', !(await page.content()).includes(FIXTURE_KEY))
      })
    } finally {
      await run?.close().catch(() => {})
      await Promise.all([anthropic, openai, ollama].map(async (server) => { await server.close().catch(() => {}) }))
      rmSync(dir, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

/** The models the Anthropic fixture lists: the one that answers and takes no effort, then two the library marks as taking the five levels. */
const PLAIN = 'claude-sonnet-4-5'
const THINKS = 'claude-sonnet-5-5'
const OPUS = 'claude-opus-4-8'

for (const scheme of SCHEMES) {
  it(`the Models page lets the person choose a model and an effort on a connected row: their Claude Code with the models it lists, a model it stopped listing, a choice the browser refused, and an API key whose model takes no effort and one whose model takes it (${scheme})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-models-choice-qa-'))
    const fixture = fixtureFiles(dir)
    const certificate = selfSigned(dir, ['api.anthropic.com'])
    const anthropic: ModelServer = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate, models: [PLAIN, THINKS, OPUS], names: { [THINKS]: 'Claude Sonnet 5.5', [OPUS]: 'Claude Opus 4.8' } })
    let run: ModelRun | undefined
    try {
      fixture.configure(MAX_PLAN, { models: RECORDED_MODELS })
      run = await launchModels({
        scheme,
        env: { ...KEYRING_ENV, ...fixture.env },
        args: [`--host-resolver-rules=${[`MAP api.anthropic.com 127.0.0.1:${String(anthropic.port)}`, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1'].join(', ')}`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]
      })
      const running = run
      await runPhase('visual states of the choice of a model and an effort', async (check) => {
        const page = await openModels(running)
        const work = await addConnection(running.app, { kind: 'anthropic', name: 'Work Anthropic' }, FIXTURE_KEY)
        check('Claude Code connects', ((await claudeHook<{ ok: boolean }>(running.app, 'connect')).ok))
        await placeFirst(running.app, work.id)
        const first = await seam<{ ok: boolean }>(running.app, 'place', `builtin:${CLAUDE_CODE_ID}`, 'LLM_0_1', 0)
        check('Claude Code is asked first', first.ok)
        check('the two rows are listed', await waitFor(async () => await page.locator('.model-row').count() === 2))
        check('the models the program listed are the options', await waitFor(async () => (await optionsOf(modelSelectOf(page, 'Claude Code'))).length === 14))

        await modelSelectOf(page, 'Claude Code').selectOption({ label: 'Opus 4.7' })
        check('the effort takes the levels of that model', await waitFor(async () => (await optionsOf(effortSelectOf(page, 'Claude Code'))).length === 6))
        await effortSelectOf(page, 'Claude Code').selectOption({ label: 'High' })
        check('the choice is kept', await waitFor(async () => await shownIn(effortSelectOf(page, 'Claude Code')) === 'High' && await shownIn(modelSelectOf(page, 'Claude Code')) === 'Opus 4.7'))
        await page.mouse.move(0, 0)
        await state(check, running.app, `integration-models-choice-claude-code-${scheme}`, {
          expected: 'orivon://settings/integrations/models lists two rows. Row 1, "Claude Code" with its mark, says "Your Claude Code · Subscription · version" a number, and has a green dot with "Connected" and a "Disconnect" button at the right. Under its name, starting where the name starts, two labelled selects side by side: "Model", showing "Opus 4.7", and "Effort", showing "High". Under the Model select, in grey, "Best for everyday, complex tasks"; under the Effort select, in grey, "A higher effort thinks longer and uses more of the plan or key."; below the model line a small outlined button "Detect again". Row 2, "Work Anthropic", has its own "Model" select showing "Default (Claude Fixture)" and no Effort select. The selects have a border, a down arrow at the right and readable text, and nothing overlaps or is cut at a side.',
          action: 'Connected the Anthropic fixture and the Claude Code fixture (which lists fourteen models), then picked Opus 4.7 and the effort High on the Claude Code row with the selects.'
        })

        fixture.configure(MAX_PLAN, { models: (RECORDED_MODELS as Array<{ value: string }>).filter((model) => model.value !== 'claude-opus-4-7') })
        await rowOf(page, 'Claude Code').locator('button', { hasText: 'Detect again' }).click()
        check('the choice the program stopped listing is shown as gone', await waitFor(async () => (await shownIn(modelSelectOf(page, 'Claude Code'))) === 'No longer offered'))
        await page.mouse.move(0, 0)
        await state(check, running.app, `integration-models-choice-stale-${scheme}`, {
          expected: 'The Claude Code row shows its "Model" select with "No longer offered" in it, and under the select, in an amber or orange colour that is readable in this colour scheme, the line "The model you chose is no longer offered, so calls use the default." The "Effort" select still shows "High" with its grey line about a higher effort, because the default model takes it. The "Detect again" button is below the amber line and is enabled. Row 2 is as before. Nothing overlaps and nothing is cut.',
          action: 'Made the fixture program stop listing Opus 4.7 and pressed Detect again.'
        })

        await modelSelectOf(page, 'Work Anthropic').evaluate((select: HTMLSelectElement) => {
          select.append(new Option('Ghost', 'gpt-ghost'))
          select.value = 'gpt-ghost'
          select.dispatchEvent(new Event('change', { bubbles: true }))
        })
        await textWhen(async () => await refusalOf(page, 'Work Anthropic'), /not on the connection/)
        await page.mouse.move(0, 0)
        await state(check, running.app, `integration-models-choice-refused-${scheme}`, {
          expected: 'On the "Work Anthropic" row the "Model" select is back to "Default (Claude Fixture)" and, under the controls and across the row, one line in the error colour reads "That model is not on the connection\'s list." The Claude Code row above is as in the state before: its Model select still shows "No longer offered" with the amber line. Nothing overlaps and nothing is cut.',
          action: 'Sent the browser a model that its list does not hold from the Work Anthropic row.'
        })

        check('Claude Code disconnects', (await claudeHook<{ ok: boolean }>(running.app, 'disconnect').then(() => true, () => false)))
        check('only the key is listed', await waitFor(async () => await page.locator('.model-row').count() === 1))
        await modelSelectOf(page, 'Work Anthropic').selectOption({ label: 'Claude Fixture' })
        check('the model that takes no effort draws no effort select', await waitFor(async () => (await shownIn(modelSelectOf(page, 'Work Anthropic'))) === 'Claude Fixture' && (await effortSelectOf(page, 'Work Anthropic').count()) === 0 && (await refusalOf(page, 'Work Anthropic')) === ''))
        await page.mouse.move(0, 0)
        await state(check, running.app, `integration-models-choice-api-key-no-effort-${scheme}`, {
          expected: 'orivon://settings/integrations/models lists one row, "Work Anthropic" (Anthropic · Per request), connected. Under its name there is one labelled select, "Model", showing "Claude Fixture", with nothing under it, and no "Effort" select and no "Detect again" button, because the model takes no effort and the connection is not the person\'s Claude Code. Nothing overlaps and nothing is cut.',
          action: 'Disconnected Claude Code and picked the model that takes no effort on the Anthropic row.'
        })

        await modelSelectOf(page, 'Work Anthropic').selectOption({ label: 'Claude Sonnet 5.5' })
        await effortSelectOf(page, 'Work Anthropic').waitFor()
        await effortSelectOf(page, 'Work Anthropic').selectOption({ label: 'Max' })
        check('the effort is kept', await waitFor(async () => (await shownIn(effortSelectOf(page, 'Work Anthropic'))) === 'Max' && (await shownIn(modelSelectOf(page, 'Work Anthropic'))) === 'Claude Sonnet 5.5'))
        await page.mouse.move(0, 0)
        await state(check, running.app, `integration-models-choice-api-key-effort-${scheme}`, {
          expected: 'The "Work Anthropic" row has two labelled selects side by side: "Model" showing "Claude Sonnet 5.5" and "Effort" showing "Max", with the grey line "A higher effort thinks longer and uses more of the plan or key." under the Effort select. There is no "Detect again" button. Nothing overlaps and nothing is cut.',
          action: 'Picked the model that takes the five levels and the effort Max on the Anthropic row.'
        })
        check('no key is in the page', !(await page.content()).includes(FIXTURE_KEY))
      })
    } finally {
      await run?.close().catch(() => {})
      await anthropic.close().catch(() => {})
      rmSync(dir, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

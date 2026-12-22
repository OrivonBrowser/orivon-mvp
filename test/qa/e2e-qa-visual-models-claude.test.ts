// Visual QA of the person's Claude Code on the Models page of orivon://settings/integrations: the sheet that connects it, its row with a model and an effort chosen, and a model the program stopped listing, each
// in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { MAX_PLAN, RECORDED_MODELS, fixtureFiles } from '../integrations/claude-code-support.js'
import { launchModels } from '../integrations/model-support.js'
import type { ModelRun } from '../integrations/model-support.js'
import { effortSelectOf, modelSelectOf, openModels, openSheet, optionsOf, rowOf, sheetOf, shownIn, textWhen } from '../integrations/models-page-support.js'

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

for (const scheme of SCHEMES) {
  it(`the Models page connects the person's Claude Code and lets them choose its model and effort, and says when the model chosen is gone (${scheme})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-models-claude-qa-'))
    const fixture = fixtureFiles(dir)
    let run: ModelRun | undefined
    try {
      fixture.configure(MAX_PLAN, { models: RECORDED_MODELS })
      run = await launchModels({ scheme, env: { ...fixture.env } })
      const running = run
      await runPhase('visual states of the Claude Code part of the Models page', async (check) => {
        const page = await openModels(running)
        const sheet = await openSheet(page, 'Connect your Claude Code')
        await textWhen(async () => (await sheet.locator('.claude-found').textContent()) ?? '', /^Found Claude Code/)
        await state(check, running.app, `integration-models-claude-sheet-${scheme}`, {
          expected: 'The sheet is titled "Connect your own Claude Code". It says Orivon uses your own Claude Code under your plan\'s terms, starts the program you installed and signed in, never reads or keeps its sign-in, and that what it answers counts against your plan\'s limits; a grey paragraph quotes what Anthropic says about plan credentials and that the responsibility is yours. A line reads "Found Claude Code" with a version "signed in with your Max plan." Buttons "Cancel", "Check again" and a filled "Connect" that is enabled. Nothing overlaps and nothing is cut.',
          action: 'Pressed Connect your Claude Code with the fixture program signed in with a Max plan.'
        })
        await sheet.locator('button.primary', { hasText: 'Connect' }).click()
        await rowOf(page, 'Claude Code').waitFor()
        check('the sheet closes', await sheetOf(page).count() === 0)
        check('the models the program listed are the options', await waitFor(async () => (await optionsOf(modelSelectOf(page, 'Claude Code'))).length === 14))
        await modelSelectOf(page, 'Claude Code').selectOption({ label: 'Opus 4.7' })
        check('the effort takes the levels of that model', await waitFor(async () => (await optionsOf(effortSelectOf(page, 'Claude Code'))).length === 6))
        await effortSelectOf(page, 'Claude Code').selectOption({ label: 'High' })
        check('the choice is kept', await waitFor(async () => await shownIn(effortSelectOf(page, 'Claude Code')) === 'High' && await shownIn(modelSelectOf(page, 'Claude Code')) === 'Opus 4.7'))
        await page.mouse.move(0, 0)
        await state(check, running.app, `integration-models-choice-claude-code-${scheme}`, {
          expected: 'orivon://settings/integrations/models lists one row, "Claude Code" with its mark, "Your Claude Code · Subscription · version" a number, with a green dot and "Connected" and a "Disconnect" button at the right. Under its name, starting where the name starts, two labelled selects side by side: "Model" showing "Opus 4.7" and "Effort" showing "High". Under the Model select, in grey, "Best for everyday, complex tasks"; under the Effort select, in grey, "A higher effort thinks longer and uses more of the plan."; below the model line a small outlined button "Detect again". Nothing overlaps and nothing is cut at a side.',
          action: 'Connected the Claude Code fixture (which lists fourteen models), then picked Opus 4.7 and the effort High with the selects.'
        })
        fixture.configure(MAX_PLAN, { models: (RECORDED_MODELS as Array<{ value: string }>).filter((model) => model.value !== 'claude-opus-4-7') })
        await rowOf(page, 'Claude Code').locator('button', { hasText: 'Detect again' }).click()
        check('the choice the program stopped listing is shown as gone', await waitFor(async () => (await shownIn(modelSelectOf(page, 'Claude Code'))) === 'No longer offered'))
        await page.mouse.move(0, 0)
        await state(check, running.app, `integration-models-choice-stale-${scheme}`, {
          expected: 'The Claude Code row shows its "Model" select with "No longer offered" in it, and under the select, in an amber or orange colour readable in this colour scheme, "The model you chose is no longer offered, so calls use the default." The "Effort" select still shows "High" with its grey line. "Detect again" is below the amber line and enabled. Nothing overlaps and nothing is cut.',
          action: 'Made the fixture program stop listing Opus 4.7 and pressed Detect again.'
        })
      })
    } finally {
      await run?.close().catch(() => {})
      rmSync(dir, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

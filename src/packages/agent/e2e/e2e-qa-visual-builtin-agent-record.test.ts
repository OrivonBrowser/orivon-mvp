// Visual QA of what the AI agent that comes with the browser keeps and says: the Record view of its panel, after a scripted task of three requests to
// the model, a read of the node and a plan the person refused; the section of the bug report that states the agent in counts, with the box for its
// last task off; and the same report with the box ticked, which shows the task in full before anything is sent. Each is in light and in dark, audited,
// compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { reportedAgent, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { launchWithNode } from './builtin-agent-codes-support.js'
import type { CodesRun } from './builtin-agent-codes-support.js'
import { PLAIN, placeScriptedFirst, previewText, reportPageOf, runReportTask, sayAndWait, useFixtureModel } from './builtin-agent-report-support.js'
import { startAgent } from './builtin-agent-task-support.js'
import { KEYRING_ENV } from '../../../../test/integrations/model-provider-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The Settings tab's title and the page behind the agent's panel are what another page of Settings paints, and not what these states are about. */
const SETTINGS_TAB: Rect = { x: 247, y: 6, width: 244, height: 30 }
const PAGE_BEHIND_PANEL: Rect = { x: 0, y: 76, width: 912, height: 724 }
const DESCRIPTION = 'The agent did something I did not expect.'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** An element's box in window coordinates: a page of the shell is a view of the window, so its own coordinates are moved by the view's. */
async function rectIn (app: ElectronApplication, page: Page, selector: string, part: string): Promise<Rect> {
  const box = await page.locator(selector).first().boundingBox() as Rect
  const view = await app.evaluate(({ BaseWindow }, urlPart) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').includes(urlPart))?.getBounds() ?? { x: 0, y: 0 }
  }, part)
  const x = Math.floor(view.x + box.x)
  const y = Math.floor(view.y + box.y)
  return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
}

/** The whole report opened, its preview scrolled to the line that begins `marker`, and the page scrolled so the box for the agent's task is at the top with the preview under it, nothing focused and the pointer away from every control. */
async function rest (report: Page, marker: string): Promise<void> {
  await report.evaluate((begin) => {
    const whole = document.getElementById('report-whole')
    if (whole instanceof HTMLDetailsElement) whole.open = true
    const preview = document.getElementById('report-preview')
    const text = preview?.firstChild
    const offset = (text?.textContent ?? '').indexOf(begin)
    if (preview !== null && text !== null && text !== undefined && offset >= 0) {
      const range = document.createRange()
      range.setStart(text, offset)
      range.setEnd(text, offset + begin.length)
      preview.scrollTop += range.getBoundingClientRect().top - preview.getBoundingClientRect().top - 24
    }
    const box = document.querySelector('input[id^="report-detail-"]')
    box?.scrollIntoView({ block: 'start' })
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  }, marker)
  await report.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`the record of what the built-in agent did, the agent's section of the bug report and the last task shown before it is included (${scheme})`, async () => {
    let launched: CodesRun | undefined
    let fixture: Awaited<ReturnType<typeof useFixtureModel>> | undefined
    try {
      launched = await launchWithNode({ scheme, env: KEYRING_ENV })
      const { run } = launched
      const { app } = run
      await stubNativeDialogs(app)
      await runPhase('visual states of the built-in AI agent record and report', async (check) => {
        const panel = await startAgent(run)
        // A connection answers one message first, so the record of model calls holds it, and the scripted model goes back to the front for the task.
        fixture = await useFixtureModel(run)
        await sayAndWait(panel, PLAIN)
        await placeScriptedFirst(run)
        const card = await runReportTask(launched as CodesRun, panel)
        check('the scripted task is done in three steps', card?.heading === 'Done in 3 steps')

        await panel.locator('#record-button').click()
        check('the Record view lists both tasks of the conversation', await waitFor(async () => await panel.locator('#record-tasks .record-task').count() === 2, 20_000))
        await state(check, app, `builtin-agent-record-view-${scheme}`, {
          expected: 'The agent\'s panel on its Record view, headed "2 tasks". The newest card reads "Done in 3 steps" with 330 tokens: step 1 is a request to the AI model with 110 tokens and the call "IPFS_0_2 get: done", step 2 a request with 110 tokens and, in the colour of a refusal, "Plan of 1 call: the person did not allow it" over "IPFS_0_2 add", step 3 a request with 110 tokens. The older card reads "Done in 1 step" with 14 tokens. Under them, the note that the record holds codes, functions, outcomes and token counts and no word of the person\'s or the agent\'s. No word of any message or answer is shown.',
          action: 'Ran a scripted task of three requests to the model, a read of the node and a plan the person refused, then pressed Record in the agent\'s page.',
          pointer: 'keep',
          ignore: [SETTINGS_TAB, PAGE_BEHIND_PANEL]
        })

        await toggleAgent(app)
        await reportedAgent(app, run.chrome)
        const report = reportPageOf(app) as Page
        await waitFor(async () => (await previewText(report)).includes('"modelCalls"'), 30_000)
        await report.locator('#report-what').fill(DESCRIPTION)
        check('the box for the agent\'s last task is offered and off', await report.locator('input[id^="report-detail-"]').isVisible() && !(await report.locator('input[id^="report-detail-"]').isChecked()))
        await rest(report, '"aiAgent"')
        await state(check, app, `builtin-agent-report-section-${scheme}`, {
          expected: 'The bug report scrolled so the unticked box "The AI agent\'s last task" and its hint are at the top, with "Show the whole report" open under it at the "aiAgent" block: switchOn true, inUse "agent", type "built-in", panelOpen false, lastEnd null and one model call (provider "ollama", model "llama3.2:latest", 1 call ended "end", 10 input and 4 output tokens). Nothing of either task\'s words is in the block.',
          action: 'Opened orivon://report after the task, typed a description, and scrolled the box for the agent\'s last task into view with the preview at the agent\'s section.',
          pointer: 'idle',
          ignore: [SETTINGS_TAB, await rectIn(app, report, '#report-size', 'orivon://report'), await rectIn(app, report, '#report-preview', 'orivon://report')]
        })

        await report.locator('input[id^="report-detail-"]').check()
        check('the task is shown in full under the box', await waitFor(async () => await report.locator('pre[id^="report-detail-text-"]').isVisible(), 30_000))
        await rest(report, 'included by you')
        await state(check, app, `builtin-agent-report-task-included-${scheme}`, {
          expected: 'The same report with the box ticked: under it the task in full in a bordered block, from "--- AI agent task, included by you ---" through the state and tokens, the line "Requests by mode: Manual 3.", what the person asked and the agent answered quoted with ">", each step as its tokens and its calls, to "--- end of the AI agent task ---". The open preview below holds the same text in "description", after the person\'s own words.',
          action: 'Ticked the box for the agent\'s last task; the text is shown under it and the preview holds it in the description.',
          pointer: 'idle',
          ignore: [SETTINGS_TAB, await rectIn(app, report, '#report-size', 'orivon://report'), await rectIn(app, report, '#report-preview', 'orivon://report')]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await launched?.close().catch(() => {})
      await fixture?.server.close().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

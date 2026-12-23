// Visual QA of the task states in the panel of the AI agent that comes with the browser: a task at work with its first step on the card and
// its second being written, the same task stopped, a task paused between steps, a task the daily limit the person set stopped part-way, and a task that failed with the words
// that say why under its heading, each in light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { describeFailure } from '../integration/answer.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { lastAnswer, say } from './builtin-agent-support.js'
import { LIMIT_ROW, cardIn, finalStep, hangStep, lastCard, openLimitPage, queueScripts, setDailyLimit, startAgent, toolStep } from './builtin-agent-task-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address text, which the fixture page behind the panel puts there: it is not what the state is about. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The scroll bar of the Settings sidebar behind the panel: its thumb is as long as the sidebar is short of the window, so it moves whenever Settings gains an entry. */
const SETTINGS_SCROLL: Rect = { x: 262, y: 72, width: 12, height: 728 }

/** The page the person has open behind the panel, which is the Integrations entry the limit was set on and not what this state is about; the panel is the right 340 pixels of the window. */
const BEHIND_THE_PANEL: Rect = { x: 0, y: 0, width: 940, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the panel of the agent that comes with the browser shows a task at work, stopped, paused, stopped by the person's daily limit and failed (${scheme})`, async () => {
    let run: ModelRun | undefined
    try {
      run = await launchModels({ scheme })
      const { app } = run
      await stubNativeDialogs(app)
      await runPhase('visual task states of the built-in AI agent panel', async (check) => {
        const panel = await startAgent(run!)

        // ---- a task at work: its first step is on the card and its second is being written ----
        await queueScripts(run!, [toolStep('call-1', 'Reading the page.'), hangStep])
        await say(panel, 'Summarise the page')
        check('the second step is being written, with the first on the card', await waitFor(async () => (await lastAnswer(panel)) === 'Starting' && (await lastCard(panel))?.heading === 'Working: 1 step so far' && await panel.locator('#stop').isVisible(), 30_000))
        check('Pause and Stop are offered, and the box takes words for the task', await panel.locator('#pause').isVisible() && await panel.locator('#stop').isVisible() && await panel.locator('#steer').isVisible() && !(await panel.locator('#send').isVisible()))
        await state(check, app, `builtin-agent-task-running-${scheme}`, {
          expected: `The agent's page in the side panel shows the message "Summarise the page" in an outlined bubble. Under it a card with a blue bar at its left edge reads "Working: 1 step so far" in bold, then "110 tokens" dimmer, then one step "Step 1" with the words "Reading the page." and under them the line "get_time: failed" with the dimmer words "Tool get_time not found". Under the card a shaded bubble reads "Starting". At the bottom the text box shows the hint "Add words for the next step" above three buttons: "Add to the task" filled, "Pause" and "Stop". No "Send" button is shown. Nothing overlaps and nothing is cut.`,
          action: 'Sent "Summarise the page" and waited for the second step of the scripted task to start writing.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })

        await panel.locator('#stop').click()
        const stopped = await cardIn(panel, 'stopped')
        check(`Stop ends the task and the card says how far it got (${stopped?.heading ?? ''})`, stopped?.heading === 'Stopped after 2 steps')
        await state(check, app, `builtin-agent-task-stopped-${scheme}`, {
          expected: `The agent's page shows the same message, and under it the card now has a grey bar at its left edge and reads "Stopped after 2 steps" with "110 tokens"; its two steps are listed, "Step 1" with "Reading the page." and the failed call, "Step 2" with "Starting". Under the card a shaded bubble labelled "Agent (stopped)" reads "Starting". The text box is back to the hint "Write a message" with a filled "Send" button only; "Pause", "Stop" and "Add to the task" are gone. Nothing overlaps and nothing is cut.`,
          action: 'Pressed Stop in the agent\'s page while the second step was being written.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })

        // ---- a task paused between steps ----
        await panel.locator('#new').click()
        await queueScripts(run!, [toolStep('call-1', 'Looking at the page.', 2500), finalStep('Finished.')])
        await say(panel, 'Look at the page and wait for me')
        check('the first step is being written', await waitFor(async () => (await lastAnswer(panel)) === 'Looking at the page.' && await panel.locator('#pause').isVisible(), 30_000))
        await panel.locator('#pause').click()
        check('the step under way ends and the task waits', await waitFor(async () => (await lastCard(panel))?.heading === 'Paused after 1 step' && await panel.locator('#resume').isVisible(), 30_000))
        await state(check, app, `builtin-agent-task-paused-${scheme}`, {
          expected: `The agent's page shows a new conversation: the message "Look at the page and wait for me" and under it a card with an amber bar at its left edge that reads "Paused after 1 step", "110 tokens", and one step "Step 1" with "Looking at the page." and the failed call line. No answer bubble follows the card. At the bottom the hint "Add words for the next step" sits above "Add to the task" filled, "Resume" and "Stop"; "Pause" is not shown. Nothing overlaps and nothing is cut.`,
          action: 'Started a new conversation, sent a message and pressed Pause while the first step was being written.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })
        await panel.locator('#resume').click()
        check('Resume lets it finish', await waitFor(async () => (await lastCard(panel))?.state === 'done' && !(await panel.locator('#stop').isVisible()), 30_000))

        // ---- a task the daily limit the person set stops part-way ----
        await panel.locator('#new').click()
        const limitPage = await openLimitPage(run!)
        const usedSoFar = Number(/^([\d,]+) /.exec((await limitPage.locator(`${LIMIT_ROW} .budget-use`).textContent()) ?? '')?.[1]?.replace(/,/g, '') ?? Number.NaN)
        check('the agent has no limit until one is set, and the day\'s use is read from its entry', Number.isFinite(usedSoFar) && ((await limitPage.locator(`${LIMIT_ROW} .budget-use`).textContent()) ?? '').endsWith('tokens used today (no limit)'))
        await setDailyLimit(limitPage, String(usedSoFar + 200))
        check('a limit of 200 tokens more than the day has used is set on the agent\'s entry', await waitFor(async () => ((await limitPage.locator(`${LIMIT_ROW} .budget-use`).textContent()) ?? '').includes(` of ${(usedSoFar + 200).toLocaleString('en-US')} tokens used today`), 30_000))
        await queueScripts(run!, Array.from({ length: 6 }, (_, index) => toolStep(`call-${String(index + 1)}`, 'Still going.')))
        await say(panel, 'Keep going')
        const limited = await cardIn(panel, 'failed')
        check(`the limit stops it after the steps it allowed, and the card says so (${limited?.heading ?? ''})`, limited?.heading === 'Failed after 2 steps' && limited.failure === describeFailure('budget') && limited.tokens === '220 tokens', JSON.stringify([limited?.heading, limited?.failure, limited?.tokens]))
        await panel.locator('#messages .task').last().evaluate((card) => { card.scrollIntoView({ block: 'start' }) })
        await state(check, app, `builtin-agent-task-limit-${scheme}`, {
          expected: `The agent's page shows a red notice line near the top (the sentence below once more), and in the list under it a card, scrolled to its top, with a red bar at its left edge that reads "Failed after 2 steps" in bold, and directly under it the sentence "The daily limit you set for the agent's use of your AI model is used up. You can change it in the agent's entry under Integrations, on orivon://integrations." in the card's own text colour and size, then "220 tokens" dimmer, and a list of two steps, "Step 1" and "Step 2", each with "Still going." and the failed call line. The text box shows the hint "Write a message" and a filled "Send" button only. Nothing overlaps and nothing is cut except by the list's own scrolling.`,
          action: 'Started a new conversation, set a daily limit of 200 tokens more than the day had used on the agent\'s entry in Integrations, and sent a message the scripted model answered with a tool call at every step until the browser refused the third.',
          pointer: 'keep',
          ignore: [BEHIND_THE_PANEL]
        })

        // ---- a task the day's budget refuses ----
        await panel.locator('#new').click()
        const entry = await openLimitPage(run!)
        await setDailyLimit(entry, '1')
        check('a limit of one token on the agent\'s entry is passed already', await waitFor(async () => /of 1 tokens used today$/.test((await entry.locator(`${LIMIT_ROW} .budget-use`).textContent()) ?? ''), 30_000))
        await say(panel, 'Summarise the page once more')
        const failed = await cardIn(panel, 'failed')
        check('the refusal ends it, and the card says how far it got and why', failed?.heading === 'Failed after 0 steps' && failed.failure === describeFailure('budget'), JSON.stringify([failed?.heading, failed?.failure]))
        await state(check, app, `builtin-agent-task-failed-${scheme}`, {
          expected: `The agent's page shows the message "Summarise the page once more" and under it a card with a red bar at its left edge that reads "Failed after 0 steps" in bold, and directly under it the sentence "The daily limit you set for the agent's use of your AI model is used up. You can change it in the agent's entry under Integrations, on orivon://integrations." in the card's own text colour and size, then "0 tokens" dimmer, and no steps. The same sentence shows once more in the red notice line near the top of the page. The text box shows the hint "Write a message" and a filled "Send" button only. Nothing overlaps and nothing is cut.`,
          action: 'Started a new conversation, set a daily limit of one token on the agent\'s entry in Integrations, which the day\'s use had passed, and sent a message.',
          pointer: 'keep',
          ignore: [BEHIND_THE_PANEL]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run?.close().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

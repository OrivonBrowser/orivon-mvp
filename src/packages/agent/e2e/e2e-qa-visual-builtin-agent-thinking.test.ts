// Visual QA of the reasoning on the task card of the AI agent that comes with the browser: a task of two steps that thought before each, with the
// reasoning of its first step opened and the second shut, a plain answer that was thought about, whose card shows the reasoning shut, and a task of two steps
// whose model thought and did not share its words, whose card says so under each step, each in light and in dark, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { lastAnswer, say } from './builtin-agent-support.js'
import { cardIn, lastCard, queueScripts, startAgent, thoughtFinal, thoughtStep } from './builtin-agent-task-support.js'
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

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the task card of the agent that comes with the browser shows the reasoning of a step under it, shut or open, in a task and in a plain answer (${scheme})`, async () => {
    let run: ModelRun | undefined
    try {
      run = await launchModels({ scheme })
      const { app } = run
      await stubNativeDialogs(app)
      await runPhase('visual reasoning states of the built-in AI agent panel', async (check) => {
        const panel = await startAgent(run!)

        // ---- a task of two steps that thought before each: the first opened, the second shut ----
        await queueScripts(run!, [
          thoughtStep('call-1', ['The person wants the page summarised. I should read the page first, then see what it links to before I write anything.\n\n', 'If it has no links I can answer from its text alone.'], 'Reading the page.'),
          thoughtFinal(['The page is short, so one paragraph will do.'], 'The page is a short note about the opening hours.')
        ])
        await say(panel, 'Summarise the page')
        const done = await cardIn(panel, 'done')
        check(`the card ends with the two steps, each with the reasoning it gave (${JSON.stringify(done?.steps.map((step) => step.thinking.length))})`, done?.heading === 'Done in 2 steps' && done.steps.length === 2 && done.steps.every((step) => step.thinkingLabel === 'Thinking' && step.thinkingOpen === false))
        await panel.locator('#messages .task .step-thinking > summary').first().click()
        check('the person opens the reasoning of the first step and the second stays shut', await waitFor(async () => (await lastCard(panel))?.steps.map((step) => step.thinkingOpen).join() === 'true,false', 20_000))
        check('and the answer is written under the card', await waitFor(async () => (await lastAnswer(panel)) === 'The page is a short note about the opening hours.', 20_000))
        await state(check, app, `builtin-agent-thinking-open-${scheme}`, {
          expected: `The agent's page in the side panel shows the message "Summarise the page" in an outlined bubble. Under it a card with a grey bar at its left edge reads "Done in 2 steps" in bold, then "220 tokens" dimmer. Its first step, "Step 1", has the dim word "Thinking" with a small downward-pointing triangle before it, and under that, set off by a thin vertical line at its left and in dimmer, smaller text, the reasoning in two paragraphs: "The person wants the page summarised. I should read the page first, then see what it links to before I write anything." and "If it has no links I can answer from its text alone."; under the reasoning come the words "Reading the page." and the line "get_time: failed" in red with the dimmer words "Tool get_time not found". The second step, "Step 2", has "Thinking" with a small right-pointing triangle and nothing under it, then the words "The page is a short note about the opening hours.". The list of messages has a scroll bar, and the shaded "Agent" bubble that says the same words is under the card, scrolled out of view. At the bottom the text box shows the hint "Write a message" above a filled "Send" button. The reasoning wraps inside the card and nothing overlaps or is cut.`,
          action: 'Sent "Summarise the page", waited for the scripted task of two steps to end, and opened the reasoning of its first step.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })

        // ---- a plain answer that was thought about: the card shows the reasoning shut ----
        await panel.locator('#new').click()
        await queueScripts(run!, [thoughtFinal(['A greeting needs no tools, only a friendly line back.'], 'Hello! How can I help?')])
        await say(panel, 'Hello')
        const plain = await cardIn(panel, 'done')
        check(`the card of a plain answer holds the one step with its reasoning, shut (${plain?.heading ?? ''})`, plain?.heading === 'Done in 1 step' && plain.steps.length === 1 && plain.steps[0]?.thinkingOpen === false)
        check('and the answer is written under the card', await waitFor(async () => (await lastAnswer(panel)) === 'Hello! How can I help?', 20_000))
        await state(check, app, `builtin-agent-thinking-plain-${scheme}`, {
          expected: `The agent's page shows a new conversation: the message "Hello" in an outlined bubble. Under it a card with a grey bar at its left edge reads "Done in 1 step" in bold with "110 tokens" dimmer, and one step, "Step 1", with the dim word "Thinking" and a small right-pointing triangle before it and nothing else: the card does not say the answer's words. Under the card a shaded bubble labelled "Agent" reads "Hello! How can I help?". The text box shows the hint "Write a message" and a filled "Send" button. Nothing overlaps and nothing is cut.`,
          action: 'Started a new conversation and sent "Hello", which the scripted model thought about before answering.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })

        // ---- a task whose model thought and did not share its words: the card says so under each step, plainly ----
        await panel.locator('#new').click()
        await queueScripts(run!, [thoughtStep('call-1', [''], 'Reading the page.'), thoughtFinal([''], 'The shop opens at nine.')])
        await say(panel, 'Check the opening hours')
        const withheld = await cardIn(panel, 'done')
        check(`the card ends with the two steps, each with the line that says the thought was not shared and nothing to open (${JSON.stringify(withheld?.steps.map((step) => step.thought))})`, withheld?.heading === 'Done in 2 steps' && withheld.steps.length === 2 && withheld.steps.every((step) => step.thought === 'Thought' && step.thoughtNote !== '' && !step.thoughtOpens && step.thinking === ''))
        check('and the answer is written under the card', await waitFor(async () => (await lastAnswer(panel)) === 'The shop opens at nine.', 20_000))
        await state(check, app, `builtin-agent-thinking-not-shared-${scheme}`, {
          expected: `The agent's page shows a new conversation: the message "Check the opening hours" in an outlined bubble. Under it a card with a grey bar at its left edge reads "Done in 2 steps" in bold, then "220 tokens" dimmer. Its first step, "Step 1", has under its label one line in small dim text: the word "Thought" followed by the same dim text in italics, "This connection does not share the model's reasoning.", with no triangle before it and nothing to open; under it come the words "Reading the page." and the line "get_time: failed" in red with the dimmer words "Tool get_time not found". The second step, "Step 2", has the same line "Thought" with its italic note, then the words "The shop opens at nine.". The shaded "Agent" bubble that says the same words, "The shop opens at nine.", is under the card. At the bottom the text box shows the hint "Write a message" above a filled "Send" button. The note wraps onto a second line inside the card, ending in "reasoning.", and nothing overlaps or is cut.`,
          action: 'Started a new conversation and sent "Check the opening hours", which the scripted model thought about in each of two steps without sharing the words.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run?.close().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

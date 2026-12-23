// Visual QA of the calls of codes in the panel of the AI agent that comes with the browser: the question for a content id its model composed, a task
// waiting on the plan card of the browser with a read done and the plan running on its card, and the same task ended with a read that was done, a plan the person allowed and a write the person refused,
// each in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { AGENT_NAME, AGENT_ADDRESS } from '../integration/declaration.js'
import { pressReject, waitConfirm } from '../../../../test/support/confirm-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { say } from './builtin-agent-support.js'
import { NOTE, PLAN_MESSAGE, WHY, allowComposedRead, callStep, launchWithNode, newCard } from './builtin-agent-codes-support.js'
import type { CodesRun } from './builtin-agent-codes-support.js'
import { cardsOf, finalStep, lastCard, queueScripts, startAgent } from './builtin-agent-task-support.js'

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
  it(`the panel of the agent that comes with the browser shows the calls of codes on a task's card: a composed content id asked about, a plan waiting, then a read done, a plan allowed and a write refused (${scheme})`, async () => {
    let launched: CodesRun | undefined
    try {
      launched = await launchWithNode({ scheme })
      const { run, docs } = launched
      const app = run.app
      await stubNativeDialogs(app)
      await runPhase('visual code-call states of the built-in AI agent panel', async (check) => {
        const panel = await startAgent(run)
        await run.reset()
        await queueScripts(run, [
          callStep('read-1', 'IPFS_0_2__get', { cid: docs, path: 'note.txt' }, 'Reading the note.'),
          callStep('plan-1', 'plan', { steps: [{ code: 'IPFS_0_2', function: 'add', why: WHY }] }, 'Planning to keep it.'),
          callStep('add-1', 'IPFS_0_2__add', { bytes: Buffer.from(NOTE).toString('base64'), name: 'note.txt' }, 'Keeping the note.'),
          finalStep('I did not keep the note.')
        ])
        const before = (await cardsOf(panel)).length
        await say(panel, 'Read the note and keep it')

        // ---- the question for the content id the agent composed, before anything is read ----
        const composed = await waitQuestion(app)
        await composed.waitForSelector('.q:not(.arming)')
        const composedSaid = await readQuestion(composed)
        check(`the question asks for the content id and the path in full, with Refuse on the left and Allow once on the right (${JSON.stringify([composedSaid.title, composedSaid.detail, composedSaid.buttons])})`,
          composedSaid.title === 'Fetch this from the IPFS network?' && composedSaid.detail === `ipfs://${docs}/note.txt` && composedSaid.buttons.join() === 'Refuse,Allow once' && composedSaid.message.startsWith(`${AGENT_NAME} from `))
        const composedFit = await panelFits(composed)
        check('and the card sits inside its view, uncut and unscrolled', composedFit.fits, composedFit.detail)
        await state(check, app, `builtin-agent-codes-composed-read-${scheme}`, {
          expected: `The side panel at the right holds the agent's page: a bar reading "Orivon AI agent" and "agent.orivon.eth" with the mode button "Manual", the Full view icon button and the button "Stop", the heading "Ask the agent" over the buttons "Record", "Files", "Conversations" and "New", the message "Read the note and keep it" in an outlined bubble, and under it a card with a blue bar at its left edge reading "Working: 1 step so far" with a token count dimmer, then "Step 1" with the words "Reading the note." and the line "IPFS_0_2 get: running" with no other word; under the card a shaded line "Waiting for your AI model...", and at the bottom a text box with the hint "Add words for the next step" above the buttons "Add to the task", "Pause" and "Stop". Hanging under the address pill at the left is a question card titled "Fetch this from the IPFS network?" with a bold sentence reading "${AGENT_NAME} from https://agent.orivon.eth wants to read this address. Orivon did not show it this address, and cannot tell whether you typed it. If you did not, it may carry what the agent has read. Reading it sends all of it, in full below, to the IPFS network. Allow once reads this address only.", a red "High" chip at its right, and under the sentence the address in smaller type, from "ipfs://bafy" to "/note.txt", wrapped over two lines with no part of it cut, then the buttons "Refuse" (outlined) and "Allow once" (filled). The card and the dim text are readable in this colour scheme.`,
          action: 'Sent a message to a scripted task whose model reads a content id the message does not hold, and waited for the question about it.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })
        await allowComposedRead(run, panel)

        // ---- the plan card is put to the person, with the read done and the plan running on the card ----
        const asked = await waitQuestion(app)
        await asked.waitForSelector('.q:not(.arming)')
        const question = await readQuestion(asked)
        check(`the plan card names ${AGENT_NAME}`, question.title === `${AGENT_NAME} plans these steps`, JSON.stringify(question))
        check('the plan card says what it is without the name again, and counts its steps in words', question.message === PLAN_MESSAGE && question.facts.join('|') === `Agent: ${AGENT_NAME} from ${AGENT_ADDRESS}|Steps: 1, and it asks you each time`, JSON.stringify(question))
        check('the task card shows the read done and the plan running', await waitFor(async () => (await lastCard(panel))?.steps.map((step) => step.calls.join()).join('|') === 'IPFS_0_2 get: done|plan: running', 30_000))
        const fit = await panelFits(asked)
        check('the plan card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `builtin-agent-codes-plan-${scheme}`, {
          expected: `The side panel at the right holds the agent's page: the buttons "Files", "Conversations" and "New", the message "Read the note and keep it" in an outlined bubble, and under it a card with a blue bar at its left edge reading "Working: 2 steps so far" with a token count dimmer, then "Step 1" with the words "Reading the note." and the line "IPFS_0_2 get: done" with no other word, and "Step 2" with the words "Planning to keep it." and the line "plan: running"; under the card a shaded line "Waiting for your AI model...", and at the bottom a text box with the hint "Add words for the next step" above the buttons "Add to the task", "Pause" and "Stop". Hanging under the address pill at the left is a question card titled "${AGENT_NAME} plans these steps", with a bold sentence in the warning colour reading "These are the steps it plans. You are asked again before each step that changes something. The agent's reasons below are its own words, not the browser's.", then the lines "Agent: ${AGENT_NAME} from ${AGENT_ADDRESS}" and "Steps: 1, and it asks you each time", the plan's one step in the group's own words ("Keep files on this computer through IPFS (add), asks you each time") with the agent's reason ("Keep the note the person asked for.") shown as what the agent says, and the buttons "Not now" (outlined, focused) and "Go ahead" (filled). Nothing in the card is cut or scrolled and the dim text is readable in this colour scheme.`,
          action: 'Sent a message to a scripted task that reads a file from the fixture node, then declares a plan to keep one, and waited for the plan card.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })

        // ---- Go ahead, then Reject on the sheet of the write: the card ends with the three calls ----
        await answerQuestion(app, 'Go ahead')
        await pressReject(await waitConfirm(app))
        const ended = await newCard(panel, before, 'done')
        check(`the task ends in four steps with the three calls (${JSON.stringify(ended?.steps.map((step) => step.calls))})`,
          ended?.heading === 'Done in 4 steps' && ended.steps.map((step) => step.calls.join()).join('|') === 'IPFS_0_2 get: done|plan: done the person allowed it|IPFS_0_2 add: declined refused: the person did not allow it|')
        check('and the card shows no word of the note', JSON.stringify(ended).includes(NOTE) === false)
        await state(check, app, `builtin-agent-codes-task-${scheme}`, {
          expected: `The side panel holds the agent's page: the buttons "Files", "Conversations" and "New", the message "Read the note and keep it", and under it a card with a green bar at its left edge reading "Done in 4 steps" with a token count dimmer. Its steps are listed: "Step 1" with "Reading the note." and the line "IPFS_0_2 get: done"; "Step 2" with "Planning to keep it." and the line "plan: done" followed by the dimmer words "the person allowed it"; "Step 3" with "Keeping the note." and the line "IPFS_0_2 add: declined" in red followed by the dimmer words "refused: the person did not allow it"; "Step 4" with "I did not keep the note.". The conversation area scrolls inside the panel, so the person's message is cut at its top edge and a scroll bar runs at its right; under the card a shaded bubble labelled for the agent reads "I did not keep the note." No question card or sheet is on screen, the text box is back to the hint "Write a message" above a filled "Send" button, and nothing else is cut.`,
          action: 'Pressed Go ahead on the plan card and Reject on the sheet of the write, and waited for the task to end.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await launched?.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}

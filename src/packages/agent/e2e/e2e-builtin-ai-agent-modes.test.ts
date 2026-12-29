// The AI agent that comes with the browser is told the mode the person put it in, in the real shell, over the scripted model of
// test/apps/integrations/scripted-model/ and a fixture that stands in for the IPFS node. It reads its mode at the start of each request, so the
// instructions and the line on each tool that asks say Manual, Plan or Edit automatically as the person chose it, and the tools it is offered stay the
// same. In Plan a call that changes something is refused with no card and no sheet, and the model is told it is the mode's and not the person's no;
// the plan it declares is a card of three presses, and after Go ahead, edit automatically the model is told the plan was approved and the mode it is in
// now, so the same task goes on and its call goes ahead with no question; Keep planning tells it the person wants more planning and the mode is
// still Plan. The bug report's last task states how many requests ran in each mode and nothing of what was asked. The panel's empty conversation says what
// the agent does in its mode: Manual's sentence as it always was, and in each other mode the mode's name and the browser's own line, never that it asks first.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-modes.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { MODE_INSTRUCTIONS } from '../integration/modes.js'
import { TASK_BEGIN } from './builtin-agent-support.js'
import { AGENT_MODES, MODE_WORDS } from '../../../main/agent-floor/modes.js'
import type { AgentMode } from '../../../main/agent-floor/modes.js'
import { confirmGone } from '../../../../test/support/confirm-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { hosting } from '../../../../test/integrations/ai-agent-floors-support.js'
import { reportedAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_PRINCIPAL, lastAnswer, say } from './builtin-agent-support.js'
import { NOTE, WHY, callStep, launchWithNode, newCard, planCard, requestsTo } from './builtin-agent-codes-support.js'
import { previewText, reportPageOf } from './builtin-agent-report-support.js'
import { cardsOf, finalStep, queueScripts, startAgent } from './builtin-agent-task-support.js'
import { modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000
const ASKED = 'Please keep the heliotrope note on this computer'
const PLAN_BUTTONS = ['Keep planning', 'Go ahead, ask each change', 'Go ahead, edit automatically']
const CONFIRMS = 'The person confirms each call of it'
const REFUSED_IN_PLAN = 'in Plan mode a call of it is refused with no question'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

/** What the scripted model was asked in its `number`th request since the last reset, once it has been. */
const requestOf = async (run: ModelRun, number: number): Promise<Awaited<ReturnType<typeof modelWhen>>['requests'][number] | undefined> =>
  (await modelWhen(run, 'a', (state) => state.requests.length >= number)).requests[number - 1]

it('[app:builtin-ai-agent-is-told-its-mode-and-the-tools-follow-it] [app:builtin-ai-agent-refused-in-plan-is-the-modes-no-and-asks-nothing] [app:builtin-ai-agent-carries-an-approved-plan-out-in-the-same-task] [app:builtin-ai-agent-report-states-requests-per-mode] [app:builtin-ai-agent-panel-says-what-the-agent-does-in-its-mode] the built-in agent reads its mode at each request and is told it in its instructions and tool lines, a call refused in Plan asks nothing and is the mode\'s, an approved plan is carried out in the same task, the report counts the requests by mode and the panel\'s empty conversation says what the agent does in its mode', async () => {
  await runPhase('builtin-ai-agent-modes', async (record) => {
    const check = printing(record)
    let launched: Awaited<ReturnType<typeof launchWithNode>> | undefined
    try {
      launched = await launchWithNode()
      const { run, node } = launched
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const sent = Buffer.from(NOTE).toString('base64')
      const added = (): number => requestsTo(node, '/orivon/add')
      const setMode = async (mode: string): Promise<string> => (await hosting<{ ok: boolean, mode: string }>(app, 'setAgentMode', AGENT_PRINCIPAL, mode)).mode
      const plan = (why: string): Record<string, unknown> => ({ steps: [{ code: 'IPFS_0_2', function: 'add', why }] })
      const keep = (id: string): ReturnType<typeof callStep> => callStep(id, 'IPFS_0_2__add', { bytes: sent, name: 'note.txt' }, 'Keeping it.')

      // ---- 0. the empty conversation of the panel says what the agent does in the mode it is in, as the person changes it: Manual's sentence as it always was, and no claim to ask where it does not ----
      const emptyIn = async (mode: AgentMode): Promise<string> => {
        await setMode(mode)
        // The panel asks again every moment, so the line is the new mode's once it has: wait for that mode's own words, never for the old one's to be gone.
        const said = mode === 'manual' ? 'asks you before it writes' : `Mode: ${MODE_WORDS[mode].label}. ${MODE_WORDS[mode].line}`
        await waitFor(async () => ((await panel.locator('#empty').textContent()) ?? '').includes(said), 30_000)
        return (await panel.locator('#empty').textContent()) ?? ''
      }
      const lines: Record<string, string> = {}
      for (const mode of [...AGENT_MODES, 'manual' as const]) lines[mode] = await emptyIn(mode)
      check(`Manual says it asks before it writes, spends or acts as the person (${lines['manual'] ?? ''})`, lines['manual']?.endsWith('It uses only what you allowed it, and asks you before it writes, spends or acts as you.') === true)
      check(`each other mode says its name and the browser's line for it, and none says the agent asks before it writes (${JSON.stringify(lines['edits'])})`,
        (['edits', 'plan', 'auto'] as const).every((mode) => lines[mode]?.includes(`Mode: ${MODE_WORDS[mode].label}. ${MODE_WORDS[mode].line}`) === true && lines[mode]?.includes('asks you before it writes') === false))

      // ---- 1. Manual, the default: the instructions and the line on a tool that asks say so ----
      await run.reset()
      await queueScripts(run, [finalStep('Hello.')])
      await say(panel, 'Say hello')
      check('a message is answered', await waitFor(async () => (await lastAnswer(panel)) === 'Hello.', 30_000))
      const manual = await requestOf(run, 1)
      check('the instructions say the plan words of Manual', manual?.instructionsFull.includes(MODE_INSTRUCTIONS.manual) === true && !manual.instructionsFull.includes('Plan mode'))
      check(`and the tool that keeps a file says the person confirms each call of it (${manual?.toolEnds['IPFS_0_2__add'] ?? ''})`, manual?.toolEnds['IPFS_0_2__add']?.includes(CONFIRMS) === true && manual.toolEnds['IPFS_0_2__get']?.includes(CONFIRMS) === false)
      const allTools = manual?.tools.join() ?? ''

      // ---- 2. Plan: a call that changes something is refused with no card and no sheet, and the model reads that it is the mode ----
      check('the person puts the agent in Plan', await setMode('plan') === 'plan')
      await run.reset()
      await queueScripts(run, [keep('add-plan'), finalStep('I could not keep it in Plan mode.')])
      let cards = (await cardsOf(panel)).length
      await say(panel, ASKED)
      const refused = await newCard(panel, cards, 'done')
      const inPlan = await requestOf(run, 1)
      check('the instructions say Plan, in the words of Plan alone', inPlan?.instructionsFull.includes(MODE_INSTRUCTIONS.plan) === true && !inPlan.instructionsFull.includes(MODE_INSTRUCTIONS.manual))
      check(`the tool that keeps a file says a call of it is refused with no question (${inPlan?.toolEnds['IPFS_0_2__add'] ?? ''})`, inPlan?.toolEnds['IPFS_0_2__add']?.includes(REFUSED_IN_PLAN) === true && !inPlan.toolEnds['IPFS_0_2__add'].includes(CONFIRMS))
      check('and the tools offered are the same as in Manual, in the same order', inPlan?.tools.join() === allTools && allTools.includes('IPFS_0_2__add') && allTools.endsWith(',plan'))
      const afterRefusal = await requestOf(run, 2)
      check(`the model read that the mode refused it and the person was not asked (${afterRefusal?.lastFull.slice(0, 200) ?? ''})`, afterRefusal?.lastFull.includes('you are in Plan mode') === true && afterRefusal.lastFull.includes('the person was not asked') && !afterRefusal.lastFull.includes('the person did not allow it'))
      check(`the card shows the call as refused by the mode, not by the person (${JSON.stringify(refused?.steps.map((step) => step.calls))})`, refused?.steps[0]?.calls.join() === 'IPFS_0_2 add: failed refused: Plan mode' && !refused.heading.includes('you said no'))
      check('with no card, no sheet and nothing added to the node', await questionGone(app) && await confirmGone(app) && added() === 0)

      // ---- 3. Keep planning: the model reads that the person wants more planning and that it is still in Plan ----
      await run.reset()
      await queueScripts(run, [callStep('plan-1', 'plan', plan(WHY), 'Planning.'), finalStep('I will plan more.')])
      cards = (await cardsOf(panel)).length
      await say(panel, `${ASKED}, planning first`)
      const first = await planCard(app)
      check(`the plan is a card of three presses, the way out first (${JSON.stringify(first.buttons)})`, first.buttons.join() === PLAN_BUTTONS.join())
      await answerQuestion(app, 'Keep planning')
      const kept = await newCard(panel, cards, 'done')
      const afterKeep = await requestOf(run, 2)
      check(`the model read that the person wants more planning and that the mode is still Plan (${afterKeep?.lastFull.slice(0, 220) ?? ''})`, afterKeep?.lastFull.includes('The person wants more planning') === true && afterKeep.lastFull.includes('The mode is still Plan'))
      check('and its next request still says Plan', afterKeep?.instructionsFull.includes(MODE_INSTRUCTIONS.plan) === true)
      check(`the card shows the plan as not allowed (${JSON.stringify(kept?.steps.map((step) => step.calls))})`, kept?.steps[0]?.calls.join() === 'plan: declined the person wants more planning')
      check('and nothing was added', added() === 0)

      // ---- 4. Go ahead, edit automatically: the same task goes on, and its call goes ahead with no card and no sheet ----
      await run.reset()
      await queueScripts(run, [callStep('plan-2', 'plan', plan(WHY), 'Planning.'), keep('add-edit'), finalStep('The note is kept.')])
      cards = (await cardsOf(panel)).length
      await say(panel, `${ASKED}, then carry it out`)
      const second = await planCard(app)
      check(`the plan card has the same three presses (${JSON.stringify(second.buttons)})`, second.buttons.join() === PLAN_BUTTONS.join())
      await answerQuestion(app, 'Go ahead, edit automatically')
      const done = await newCard(panel, cards, 'done')
      const afterPlan = await requestOf(run, 2)
      check(`the model read that the plan was approved and the mode is now Edit automatically, to carry it out in this same task (${afterPlan?.lastFull.slice(0, 260) ?? ''})`,
        afterPlan?.lastFull.includes('The person approved the plan') === true && afterPlan.lastFull.includes('the mode is now Edit automatically') && afterPlan.lastFull.includes('Carry the plan out now, in this same task'))
      check('its instructions now say Edit automatically, not Plan', afterPlan?.instructionsFull.includes(MODE_INSTRUCTIONS.edits) === true && !afterPlan.instructionsFull.includes(MODE_INSTRUCTIONS.plan))
      check(`the tool that keeps a file no longer says a call of it asks, and the tool that pins one does (${afterPlan?.toolEnds['IPFS_0_2__add'] ?? ''})`, afterPlan?.toolEnds['IPFS_0_2__add']?.includes(CONFIRMS) === false && !afterPlan.toolEnds['IPFS_0_2__add'].includes(REFUSED_IN_PLAN) && afterPlan.toolEnds['IPFS_0_2__pin']?.includes(CONFIRMS) === true)
      check('and the tools offered are still the same', afterPlan?.tools.join() === allTools)
      check(`the task goes on in three steps: the plan approved, then the call made with no sheet (${JSON.stringify([done?.heading, done?.steps.map((step) => step.calls)])})`, done?.heading === 'Done in 3 steps' && done.steps[0]?.calls.join() === 'plan: done the person approved it' && done.steps[1]?.calls.join() === 'IPFS_0_2 add: done')
      check('the node holds the note once, and no sheet was asked', added() === 1 && await confirmGone(app) && await questionGone(app))
      const afterKept = await requestOf(run, 3)
      check('the last request reads the call went through, still in Edit automatically', afterKept?.lastFull.includes('cid') === true && afterKept.instructionsFull.includes(MODE_INSTRUCTIONS.edits))

      // ---- 5. the report: the last task states how many requests ran in each mode, and says nothing of what was asked ----
      await reportedAgent(app, run.chrome)
      const page = reportPageOf(app) as Page
      await page.locator('#report-what').fill('The agent did something I did not expect.')
      await page.locator('input[id^="report-detail-"]').check()
      check('the text of the last task is shown', await waitFor(async () => await page.locator('pre[id^="report-detail-text-"]').isVisible(), 30_000))
      // The agent writes its report right after the card says Done, and a page opened between the two shows the task as it was.
      const detail = async (): Promise<string> => (await page.locator('pre[id^="report-detail-text-"]').textContent()) ?? ''
      await waitFor(async () => {
        if (!(await detail()).includes('still running')) return true
        await page.reload()
        await page.locator('#report-what').fill('The agent did something I did not expect.')
        await page.locator('input[id^="report-detail-"]').check()
        await page.locator('pre[id^="report-detail-text-"]').waitFor()
        return false
      }, 30_000)
      const shown = await detail()
      check(`it states the requests by mode: one in Plan and two in Edit automatically (${shown.slice(0, 260)})`, shown.startsWith(TASK_BEGIN) && shown.includes('Requests by mode: Edit automatically 2, Plan 1.'))
      const previewWith = await previewText(page)
      await page.locator('input[id^="report-detail-"]').uncheck()
      await waitFor(async () => await previewText(page) !== previewWith, 20_000)
      const without = await previewText(page)
      check('and the report without the task says no word of the note, the message or the plan\'s reason', without !== previewWith && ![NOTE, ASKED, 'heliotrope', WHY].some((words) => without.includes(words)))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await launched?.close()
    }
  })
}, TEST_TIMEOUT_MS)

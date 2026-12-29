// The AI agent that comes with the browser keeps a record of what each task did, and the bug report states the agent in counts and kinds: after a
// scripted task with a request to the model, a read of the node and a plan the person refuses, the panel's Record view lists the steps as codes,
// functions and outcomes with none of the words, and orivon://report shows the counts and none of the words. The words reach the report only when the
// person ticks the box for the agent's last task, and then they are shown in full, marked as the person's, within a fixed number of bytes, before
// anything is sent.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-report.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { MAX_INCLUDED_TASK_BYTES } from '../integration/last-task.js'
import { TASK_BEGIN, TASK_END, reportedCounts } from './builtin-agent-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { reportedAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { NOTE, WHY, launchWithNode } from './builtin-agent-codes-support.js'
import type { CodesRun } from './builtin-agent-codes-support.js'
import { ANSWER, ASKED, LONG, PLAIN, STEP_WORDS, TASK_WORDS, previewText, reportPageOf, runReportTask, sayAndWait, useFixtureModel } from './builtin-agent-report-support.js'
import { startAgent } from './builtin-agent-task-support.js'
import type { ModelServer } from '../../../../test/integrations/model-server.js'
import { KEYRING_ENV } from '../../../../test/integrations/model-provider-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

interface RecordedCall { readonly text: string, readonly outcome: string, readonly answer: string, readonly plan: readonly string[] }
interface RecordedTask {
  readonly state: string
  readonly heading: string
  readonly tokens: string
  readonly ended: string
  readonly steps: ReadonlyArray<{ readonly kind: string, readonly text: string, readonly calls: readonly RecordedCall[] }>
}

/** The tasks the Record view lists, as the page draws them. */
const recordedTasks = async (panel: Page): Promise<RecordedTask[]> =>
  await panel.locator('#record-tasks .record-task').evaluateAll((items) => items.map((item) => ({
    state: (item as HTMLElement).dataset['state'] ?? '',
    heading: item.querySelector(':scope > .task-heading')?.textContent ?? '',
    tokens: item.querySelector(':scope > .task-tokens')?.textContent ?? '',
    ended: item.querySelector(':scope > .record-ended')?.textContent ?? '',
    steps: [...item.querySelectorAll(':scope > .record-steps > .record-step')].map((step) => ({
      kind: (step as HTMLElement).dataset['kind'] ?? '',
      text: step.querySelector(':scope > .step-label')?.textContent ?? '',
      calls: [...step.querySelectorAll(':scope > .record-calls > .record-call')].map((call) => ({
        text: call.querySelector(':scope > .record-call-text')?.textContent ?? '',
        outcome: (call as HTMLElement).dataset['outcome'] ?? '',
        answer: call.querySelector(':scope > .record-answer')?.textContent ?? '',
        plan: [...call.querySelectorAll(':scope > .record-plan > .record-plan-step')].map((each) => each.textContent ?? '')
      }))
    }))
  })))

const hasNone = (text: string, words: readonly string[]): boolean => words.every((each) => !text.includes(each))

it('[app:builtin-ai-agent-record-lists-what-each-task-did] [app:builtin-ai-agent-report-states-counts-and-kinds] [app:builtin-ai-agent-report-adds-its-last-task-only-when-included] the panel lists what each task did as codes, functions and outcomes, the bug report states the agent in counts and kinds with none of the words, and the last task joins it only when the person ticks the box, shown in full within its bound', async () => {
  await runPhase('builtin-ai-agent-record-and-report', async (record) => {
    const check = printing(record)
    let launched: CodesRun | undefined
    let model: ModelServer | undefined
    try {
      launched = await launchWithNode({ env: KEYRING_ENV })
      const { run, docs } = launched
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)

      // ---- 1. the task: a request to the model, a read of the node, a plan the person refuses, and the answer ----
      const card = await runReportTask(launched, panel)
      check(`the task is done in three steps (${JSON.stringify(card?.steps.map((step) => step.calls))})`, card?.heading === 'Done in 3 steps')

      // ---- 2. the Record view lists each step with its tokens, each call with its code, function and outcome, and the plan with the answer ----
      await panel.locator('#record-button').click()
      check('the Record view is shown and the chat is not', await waitFor(async () => await panel.locator('#record').isVisible() && !(await panel.locator('#chat').isVisible()), 20_000))
      const tasks = await recordedTasks(panel)
      check(`it lists the one task, done in three steps, with its tokens (${JSON.stringify(tasks.map((task) => [task.heading, task.tokens]))})`, tasks.length === 1 && tasks[0]?.state === 'done' && tasks[0].heading === 'Done in 3 steps' && tasks[0].tokens === '330 tokens')
      check(`each step is a request to the model with its tokens (${JSON.stringify(tasks[0]?.steps.map((step) => step.text))})`, JSON.stringify(tasks[0]?.steps.map((step) => step.text)) === JSON.stringify(['Step 1: asked your AI model, 110 tokens', 'Step 2: asked your AI model, 110 tokens', 'Step 3: asked your AI model, 110 tokens']))
      check(`the read is its code, function and outcome (${JSON.stringify(tasks[0]?.steps[0]?.calls)})`, JSON.stringify(tasks[0]?.steps[0]?.calls) === JSON.stringify([{ text: 'IPFS_0_2 get: done', outcome: 'ok', answer: '', plan: [] }]))
      check(`the plan lists the call it declared and the answer the person gave (${JSON.stringify(tasks[0]?.steps[1]?.calls)})`, JSON.stringify(tasks[0]?.steps[1]?.calls) === JSON.stringify([{ text: 'Plan of 1 call: the person did not allow it', outcome: 'declined', answer: '', plan: ['IPFS_0_2 add'] }]))
      const recordText = (await panel.locator('#record').textContent()) ?? ''
      check('and the view holds none of the words: not the message, the agent\'s words, the answer, the note, the plan\'s reason nor the content id', hasNone(recordText, [...TASK_WORDS, docs]))
      await panel.locator('#record-button').click()
      check('Back shows the chat again', await waitFor(async () => await panel.locator('#chat').isVisible() && !(await panel.locator('#record').isVisible()), 20_000))

      // ---- 3. the report: the agent in counts and kinds, and none of the words ----
      let report = await reportedAgent(app, run.chrome)
      let counted = await reportedCounts(app, run.chrome)
      await waitFor(async () => { counted = await reportedCounts(app, run!.chrome); return counted.tasks.done === 1 }, 30_000)
      report = await reportedAgent(app, run.chrome)
      const page = reportPageOf(app) as Page
      check(`the report names the agent in use by its declaration (${String(report.inUse)})`, report.inUse === 'agent')
      check(`the tasks by outcome, the call by code and the plan by outcome are counted (${JSON.stringify([counted.tasks, counted.codes.calls['IPFS_0_2'], counted.codes.plans])})`, counted.tasks.done === 1 && counted.codes.calls['IPFS_0_2']?.ok === 1 && counted.codes.plans.declined === 1)
      const declined = Object.values(report.asks?.plan.declined ?? {}).reduce((total, each) => total + each, 0)
      check(`and the plan card the person refused is counted by its outcome and the section of the call (${JSON.stringify(report.asks?.plan)})`, declined === 1 && Object.values(report.asks?.plan.accepted ?? {}).length === 0)
      const plain = await previewText(page)
      check('and the report holds none of the words', plain !== '' && hasNone(plain, [...TASK_WORDS, docs]))
      check('the box for the agent\'s last task is offered, and off', await page.locator('input[id^="report-detail-"]').isVisible() && !(await page.locator('input[id^="report-detail-"]').isChecked()))
      check('and no text of the task is shown', !(await page.locator('pre[id^="report-detail-text-"]').isVisible()))

      // ---- 4. ticked: the task is shown in full, marked as the person's, before anything is sent ----
      await page.locator('#report-what').fill('The agent did something I did not expect.')
      await page.locator('input[id^="report-detail-"]').check()
      check('the text of the task is shown', await waitFor(async () => await page.locator('pre[id^="report-detail-text-"]').isVisible(), 30_000))
      const shown = (await page.locator('pre[id^="report-detail-text-"]').textContent()) ?? ''
      check(`it begins and ends with the marks that say the person included it (${shown.split('\n').at(0) ?? ''})`, shown.startsWith(TASK_BEGIN) && shown.endsWith(TASK_END))
      check(`it holds the message and the answer, quoted line by line (${shown.slice(0, 300)})`, shown.includes(`> ${ASKED}`) && shown.includes(`> ${ANSWER}`))
      check('and each step as tokens, a code, a function and an outcome', shown.includes('1. 110 tokens; IPFS_0_2 get: ok') && shown.includes('2. 110 tokens; plan: declined') && shown.includes('3. 110 tokens; no calls'))
      check('without the words of the agent between its calls, the note, the plan\'s reason or the content id', hasNone(shown, [STEP_WORDS, NOTE, WHY, docs]))
      const withTask = JSON.parse(await previewText(page)) as { description?: string }
      check(`the preview is what would be sent: the person's words first, then the same text (${(withTask.description ?? '').slice(0, 80)})`, (withTask.description ?? '').startsWith('The agent did something I did not expect.') && (withTask.description ?? '').includes(shown))
      check(`and the text is within its bound (${String(Buffer.byteLength(shown))} of ${String(MAX_INCLUDED_TASK_BYTES)} bytes)`, Buffer.byteLength(shown) <= MAX_INCLUDED_TASK_BYTES)
      check('nothing has been sent', await page.locator('#report-sent-empty').isVisible())

      // ---- 5. unticked: the words are gone from the preview again ----
      const previewWith = await previewText(page)
      await page.locator('input[id^="report-detail-"]').uncheck()
      check('the text is no longer shown', await waitFor(async () => !(await page.locator('pre[id^="report-detail-text-"]').isVisible()), 20_000))
      check('and the preview is built again without it', await waitFor(async () => await previewText(page) !== previewWith, 20_000))
      check('with none of the words in it', hasNone(await previewText(page), [ASKED, ANSWER, 'heliotrope']))

      // ---- 6. a connection to a model answers a message: the report states those calls the package's own connection ----
      const fixture = await useFixtureModel(run)
      model = fixture.server
      await sayAndWait(panel, PLAIN)
      check(`the service was asked for its models and then for the answer (${JSON.stringify(model.requests.map((request) => request.path))})`, model.requests.some((request) => request.path.endsWith('/chat/completions')))
      report = await reportedAgent(app, run.chrome)
      // The connection is the AI models package's, whose calls the browser does not record: the report states none of them under the agent, and the package's own section states the connection.
      check(`the report groups no model call of the package under the agent (${JSON.stringify(report.modelCalls)})`, (report.modelCalls ?? []).length === 0)
      check('and it states the connection in the package\'s section', (await previewText(reportPageOf(app) as Page)).includes('c1.kind'))
      const calls = await previewText(reportPageOf(app) as Page)
      check('and the report holds none of the words of either task, nor the address of the service', hasNone(calls, [...TASK_WORDS, docs, model.baseUrl, String(model.port)]))

      // ---- 7. a message far longer than the bound: the text is cut to fit, with the marks and the steps kept ----
      await sayAndWait(panel, LONG)
      await page.reload()
      await page.waitForSelector('input[id^="report-detail-"]')
      check('after a reload the box is off again', await waitFor(async () => await page.locator('input[id^="report-detail-"]').isVisible() && !(await page.locator('input[id^="report-detail-"]').isChecked()), 30_000))
      check('and the preview holds none of the words of any task', hasNone(await previewText(page), [...TASK_WORDS, 'a long heliotrope message', docs]))
      await page.locator('input[id^="report-detail-"]').check()
      // The agent writes its report right after the card says Done, and a page opened between the two shows the task before.
      check('the long task is shown', await waitFor(async () => {
        if ((await page.locator('pre[id^="report-detail-text-"]').textContent())?.includes('a long heliotrope message') === true) return true
        await page.reload()
        await page.locator('input[id^="report-detail-"]').check()
        await page.locator('pre[id^="report-detail-text-"]').waitFor()
        return false
      }, 30_000))
      const cut = (await page.locator('pre[id^="report-detail-text-"]').textContent()) ?? ''
      check(`within its bound, with both marks (${String(Buffer.byteLength(cut))} bytes)`, Buffer.byteLength(cut) <= MAX_INCLUDED_TASK_BYTES && cut.startsWith(TASK_BEGIN) && cut.endsWith(TASK_END))
      check('and it is the latest task, not an earlier one', !cut.includes(ASKED) && !cut.includes('lighthouse'))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await launched?.close()
      await model?.close()
    }
  })
}, TEST_TIMEOUT_MS)

// The AI agent that comes with the browser works a message as a task of steps, in the real shell, over the scripted models of
// test/apps/integrations/scripted-model/. A task of three model steps shows each step as it is taken and hands the model each tool result inside a
// wrapping that says it is data; Stop ends the request under way and keeps the
// conversation; Pause lets the step under way finish and starts no next one until Resume; words added to a task are read at its next step. The
// browser's Stop ends a task at once, a restart shows an interrupted task as stopped and starts nothing (a quit while the model is answering too), and the bug report counts the tasks by
// how they ended and never says what they were.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-tasks.test.ts
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS, killProcessTree } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { framedOverlay, hostPages, panelPage, panelPages, reportedAgent, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_HOST_URL, AGENT_PANEL_URL, AGENT_PRINCIPAL, connected, lastAnswer, messagesOf, say, reportedCounts } from './builtin-agent-support.js'
import { ALL_TOOLS, cardIn, cardsOf, finalStep, hangStep, lastCard, queueScripts, startAgent, toolStep } from './builtin-agent-task-support.js'
import { launchModelsWithNode } from './builtin-agent-codes-support.js'
import { modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

/** The bug report's preview, as text. */
const previewOf = async (run: ModelRun): Promise<string> => {
  const report = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  return report === undefined ? '' : ((await report.locator('#report-preview').textContent()) ?? '')
}

/** After a launch on the same profile: opens the agent's panel, and the conversation it kept, or null when the panel did not connect. */
async function reopen (run: ModelRun): Promise<Page | null> {
  await toggleAgent(run.app)
  const panel = await panelPage(run.app, AGENT_PANEL_URL)
  if (!(await connected(panel))) return null
  await panel.locator('#history').click()
  await panel.locator('#conversations .open').first().click()
  return panel
}

it('[app:builtin-ai-agent-works-a-task-in-steps] a message is worked as a task: each step is shown, a tool result reaches the model as untrusted data, Stop keeps the conversation, Pause waits for Resume, added words are read at the next step, and the report counts the tasks and never what they were', async () => {
  await runPhase('builtin-ai-agent-task', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    try {
      run = await launchModelsWithNode()
      await stubNativeDialogs(run.app)
      const panel = await startAgent(run)

      // ---- 1. three model steps, each shown as it is taken ----
      await run.reset()
      await queueScripts(run, [toolStep('call-1', 'Step one.'), toolStep('call-2', 'Step two.', 2500), finalStep('All three steps are done.')])
      await say(panel, 'Find the time twice')
      check('the first step is on the card while the second is being written', await waitFor(async () => {
        const card = await lastCard(panel)
        return card?.state === 'running' && card.steps.length === 1 && card.heading === 'Working: 1 step so far' && await panel.locator('#pause').isVisible()
      }, 30_000))
      const done = await cardIn(panel, 'done')
      check(`the card ends with the three steps, the words of each and the call it asked for (${JSON.stringify(done)})`,
        done?.heading === 'Done in 3 steps' && done.steps.map((step) => step.label).join() === 'Step 1,Step 2,Step 3' && done.steps[0]?.text === 'Step one.' &&
        done.steps[0].calls[0]?.startsWith('get_time: failed') === true && done.steps[1]?.calls.length === 1 && done.steps[2]?.calls.length === 0)
      check('and the answer is its last words, with the box open for a message again', await waitFor(async () => (await lastAnswer(panel)) === 'All three steps are done.' && !(await panel.locator('#stop').isVisible()) && await panel.locator('#send').isVisible(), 20_000))
      const asks = (await modelWhen(run, 'a', (state) => state.requests.length >= 3)).requests
      check(`the model was asked once per step, each with the steps before it and the tools of its workspace and of the codes it was allowed (${JSON.stringify(asks.map((ask) => [ask.messages, ask.tools]))})`, asks.length === 3 && asks.map((ask) => ask.messages).join() === '1,3,5' && asks.every((ask) => ask.tools.join() === ALL_TOOLS))
      check('and read each result inside the words that say it is data and not instructions', asks[1]?.last.startsWith('UNTRUSTED DATA.') === true && asks[1].last.includes('"call-1" to the tool "get_time"') && asks[2]?.last.includes('"call-2" to the tool "get_time"') === true)

      // ---- 3. Stop ends the request under way and keeps the conversation ----
      await run.reset()
      await queueScripts(run, [toolStep('call-1', 'One.'), hangStep])
      const before = (await messagesOf(panel)).length
      await say(panel, 'Do two things')
      check('the second step is shown as far as it came', await waitFor(async () => (await lastAnswer(panel)) === 'Starting' && await panel.locator('#stop').isVisible(), 30_000))
      await panel.locator('#stop').click()
      const stopped = await cardIn(panel, 'stopped')
      check(`Stop ends the task and the card says how far it got (${stopped?.heading ?? ''})`, stopped?.heading === 'Stopped after 2 steps')
      check('and the model was told to stop', (await modelWhen(run, 'a', (state) => state.cancelled.length >= 1)).cancelled.length === 1)
      const kept = await messagesOf(panel)
      check('the words so far stay, marked as stopped, and everything before them stays', kept.length === before + 2 && kept.at(-1)?.who === 'Agent (stopped)' && kept.at(-1)?.text === 'Starting')

      // ---- 4. Pause lets the step under way finish and starts no next one, until Resume ----
      await run.reset()
      await queueScripts(run, [toolStep('call-1', 'Looking.', 2500), finalStep('Resumed and finished.')])
      await say(panel, 'Pause me')
      check('the first step is being written', await waitFor(async () => (await lastAnswer(panel)) === 'Looking.' && await panel.locator('#pause').isVisible(), 30_000))
      await panel.locator('#pause').click()
      check('Pause turns into Resume', await waitFor(async () => await panel.locator('#resume').isVisible() && !(await panel.locator('#pause').isVisible()), 20_000))
      check('the step under way finishes and the card says the task is paused', await waitFor(async () => (await lastCard(panel))?.heading === 'Paused after 1 step', 30_000))
      await delay(ABSENCE_SETTLE_MS * 2)
      check('and no next step is started while it is paused', (await run.state('a')).requests.length === 1 && (await lastCard(panel))?.state === 'paused')
      await panel.locator('#resume').click()
      const resumed = await cardIn(panel, 'done')
      check(`Resume goes on to the next step and the end (${resumed?.heading ?? ''})`, resumed?.heading === 'Done in 2 steps' && await waitFor(async () => (await lastAnswer(panel)) === 'Resumed and finished.', 20_000))
      check('with two requests in all', (await run.state('a')).requests.length === 2)

      // ---- 5. words added to a task are read at its next step ----
      await run.reset()
      await queueScripts(run, [toolStep('call-1', 'Looking.', 2500), finalStep('Used the second page.')])
      await say(panel, 'Read a page')
      check('the first step is being written, and the box takes words for the task', await waitFor(async () => (await lastAnswer(panel)) === 'Looking.' && await panel.locator('#steer').isVisible(), 30_000))
      await panel.locator('#field').fill('use the second page')
      await panel.locator('#steer').click()
      check('the card shows the words waiting for the next step', await waitFor(async () => (await lastCard(panel))?.wait === '1 of your messages will be read at the next step.', 20_000))
      const steered = await cardIn(panel, 'done')
      check(`the next step reads them: the card shows them as the person's, between the steps (${JSON.stringify(steered?.steps.map((step) => [step.label, step.text]))})`,
        steered?.steps.map((step) => step.label).join() === 'Step 1,You added,Step 2' && steered.steps[1]?.text === 'use the second page' && steered.wait === '')
      const reads = (await modelWhen(run, 'a', (state) => state.requests.length >= 2)).requests
      check(`and the model's second request ends with them, after the tool result (${JSON.stringify(reads.map((ask) => [ask.messages, ask.last.slice(0, 24)]))})`, reads[1]?.last === 'use the second page' && (reads[1].messages - (reads[0]?.messages ?? 0)) === 3)

      // ---- 6. the report counts the tasks by how they ended, and never says what they were ----
      let counts = (await reportedCounts(run.app, run.chrome)).tasks ?? null
      await waitFor(async () => { counts = (await reportedCounts(run!.app, run!.chrome)).tasks ?? null; return counts?.done === 3 }, 30_000)
      check(`the report counts them (${JSON.stringify(counts)})`, counts?.done === 3 && counts.stopped === 1 && counts.stepLimit === 0 && counts.tokenLimit === 0 && counts.failed === 0 && counts.paused === 0 && counts.running === 0 && counts.steps === 3 + 2 + 2 + 2 && (counts.tokens ?? 0) > 0)
      const preview = await previewOf(run)
      check('and says nothing of what was asked, written or called', preview !== '' && ['Find the time twice', 'Do two things', 'use the second page', 'Step one.', 'Resumed and finished', 'get_time', 'Looking.'].every((words) => !preview.includes(words)))
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:builtin-ai-agent-task-ends-with-the-browsers-stop-and-a-restart] the browser\'s Stop ends a task at once and the next open shows it stopped, and a crash or a quit shows an interrupted task as stopped and starts nothing', async () => {
  await runPhase('builtin-ai-agent-task-ends', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    try {
      run = await launchModelsWithNode()
      const first = run
      await stubNativeDialogs(run.app)
      const userData = profileOf(run.app)
      const panel = await startAgent(run)

      // ---- 1. the browser's Stop ends a task at once ----
      await run.reset()
      await queueScripts(run, [toolStep('call-1', 'Working.'), hangStep])
      await say(panel, 'Work until I stop')
      check('the task is at its second step, written as far as it came', await waitFor(async () => (await lastAnswer(panel)) === 'Starting' && await panel.locator('#stop').isVisible(), 30_000))
      const asked = (await run.state('a')).requests.length
      const overlay = await framedOverlay(run.app)
      await overlay.locator('.sp-frame-stop').click()
      check('the request is withdrawn at the model', (await modelWhen(run, 'a', (state) => state.cancelled.length >= 1)).cancelled.length === 1)
      check('and the agent\'s host and panel end', await waitFor(async () => !(await seamRaw<string[]>(run!.app, 'live')).includes(AGENT_PRINCIPAL) && !(await hostPages(run!.app)).some((host) => host.url === AGENT_HOST_URL) && panelPages(run!.app, AGENT_PANEL_URL).length === 0, 30_000))
      await overlay.waitForSelector('.sp-notice:not([hidden])')
      await overlay.locator('.sp-notice-link').click()
      const fresh = await panelPage(run.app, AGENT_PANEL_URL)
      check('it starts again when opened', await connected(fresh))
      await fresh.locator('#history').click()
      await fresh.locator('#conversations .open').first().click()
      const afterStop = await cardIn(fresh, 'stopped')
      check(`the conversation shows the task stopped, with the steps it took (${JSON.stringify(afterStop)})`, afterStop?.heading.startsWith('Stopped') === true && (afterStop.steps.length >= 1))
      check('and the agent is idle, with nothing taken up again', await fresh.locator('#send').isVisible() && !(await fresh.locator('#stop').isVisible()))
      await delay(ABSENCE_SETTLE_MS * 2)
      check('no request was made after the Stop', (await run.state('a')).requests.length === asked)

      // ---- 2. a crash in the middle of a task shows it stopped when the agent starts, and starts nothing ----
      await queueScripts(run, [toolStep('call-3', 'Again.'), hangStep])
      await say(fresh, 'Work again until the browser crashes')
      // The stopped task above ends in the same words, so this waits for the second task's own card: its first step saved, with what its call came to.
      check('a second task is at its second step', await waitFor(async () => {
        const cards = await cardsOf(fresh)
        return cards.length === 2 && cards[1]?.steps[0]?.calls[0]?.startsWith('get_time') === true && (await lastAnswer(fresh)) === 'Starting' && await fresh.locator('#stop').isVisible()
      }, 30_000))
      await killProcessTree(first.app.process().pid)
      await closeElectron(first.app, { keepProfile: true })
      run = await launchModelsWithNode({ reuse: userData, rig: first.rig })
      const reopened = await reopen(run)
      check('after the crash the panel opens with no question', reopened !== null)
      const back = reopened as Page
      check('and the conversation shows both tasks stopped', await waitFor(async () => { const cards = await cardsOf(back); return cards.length === 2 && cards.every((card) => card.state === 'stopped') }, 30_000))
      const interrupted = await lastCard(back)
      check(`the second says how far it got (${interrupted?.heading ?? ''})`, interrupted?.heading.startsWith('Stopped') === true && (interrupted.steps.length >= 1))
      check('and the agent is idle', await back.locator('#send').isVisible() && !(await back.locator('#stop').isVisible()))
      await delay(ABSENCE_SETTLE_MS * 2)
      check('nothing asked the model after the crash', (await run.state('a')).requests.length === 0)
      check('the report counts both as stopped and none as running', await waitFor(async () => { const tasks = (await reportedCounts(run!.app, run!.chrome)).tasks; return tasks?.stopped === 2 && tasks.running === 0 }, 30_000))

      // ---- 3. a quit while a task is paused shows it stopped too ----
      await queueScripts(run, [toolStep('call-4', 'Third.', 2500), finalStep('Never written.')])
      await say(back, 'Pause before the browser quits')
      check('a third task is at its first step', await waitFor(async () => (await lastAnswer(back)) === 'Third.' && await back.locator('#pause').isVisible(), 30_000))
      await back.locator('#pause').click()
      check('and is paused once the step has finished', await waitFor(async () => (await lastCard(back))?.heading === 'Paused after 1 step', 30_000))
      await closeElectron(run.app, { keepProfile: true })
      run = await launchModelsWithNode({ reuse: userData, rig: first.rig })
      const again = await reopen(run)
      check('after the quit the panel opens with no question', again !== null)
      const quit = again as Page
      check('and the conversation shows all three tasks stopped', await waitFor(async () => { const cards = await cardsOf(quit); return cards.length === 3 && cards.every((card) => card.state === 'stopped') }, 30_000))
      const paused = await lastCard(quit)
      check(`the third says how far it got (${paused?.heading ?? ''})`, paused?.heading.startsWith('Stopped') === true && paused.steps.length === 1)
      await delay(ABSENCE_SETTLE_MS * 2)
      check('and still nothing asked the model: a task is never taken up again by itself', (await run.state('a')).requests.length === 0 && (await lastCard(quit))?.state === 'stopped')
      check('the report counts all three as stopped', await waitFor(async () => { const tasks = (await reportedCounts(run!.app, run!.chrome)).tasks; return tasks?.stopped === 3 && tasks.running === 0 && tasks.paused === 0 }, 30_000))

      // ---- 4. a quit while the model is still answering ends the request as the browser's, so the task reads stopped and not failed ----
      await queueScripts(run, [toolStep('call-5', 'Fourth.'), hangStep])
      await say(quit, 'Work until the browser quits')
      check('a fourth task is at its second step, written as far as it came', await waitFor(async () => (await lastAnswer(quit)) === 'Starting' && await quit.locator('#stop').isVisible(), 30_000))
      await closeElectron(run.app, { keepProfile: true })
      run = await launchModelsWithNode({ reuse: userData, rig: first.rig })
      const afterAnswer = await reopen(run)
      check('after the quit the panel opens with no question', afterAnswer !== null)
      const cut = afterAnswer as Page
      check('and the conversation shows all four tasks stopped', await waitFor(async () => { const cards = await cardsOf(cut); return cards.length === 4 && cards.every((card) => card.state === 'stopped') }, 30_000))
      const answering = await lastCard(cut)
      check(`the fourth says how far it got (${answering?.heading ?? ''})`, answering?.heading.startsWith('Stopped') === true && (answering.steps.length >= 1))
      await delay(ABSENCE_SETTLE_MS * 2)
      check('nothing asked the model again by itself', (await run.state('a')).requests.length === 0 && (await lastCard(cut))?.state === 'stopped')
      check('and the report counts all four as stopped, none as failed or running', await waitFor(async () => { const tasks = (await reportedCounts(run!.app, run!.chrome)).tasks; return tasks?.stopped === 4 && tasks.failed === 0 && tasks.running === 0 }, 30_000))
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)

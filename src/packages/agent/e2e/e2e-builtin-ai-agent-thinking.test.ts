// The AI agent that comes with the browser shows what its model thought, in the real shell, over the scripted models of
// test/apps/integrations/scripted-model/. The reasoning a step gave is on the task's card under that step, shut under the words "Thinking" until the
// person opens it, drawn as text and never as markup, and it stays open however often the card is drawn again; it is no part of the step's words or of the
// answer, and no request to the model carries it; an answer that gave none (empty reasoning) shows nothing; and the conversation keeps it across a restart.
// A step whose model thought and did not share its words (an empty reasoning item) says so on the card, plainly and with nothing to open, beside the steps that
// have reasoning to read; a plain answer that was thought about this way gets no card; and the conversation keeps the line across a restart.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-thinking.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { panelPage, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_PANEL_URL, connected, lastAnswer, say } from './builtin-agent-support.js'
import { ALL_TOOLS, cardIn, cardsOf, lastCard, queueScripts, startAgent, thoughtFinal, thoughtStep } from './builtin-agent-task-support.js'
import type { Script } from './builtin-agent-task-support.js'
import { launchModelsWithNode } from './builtin-agent-codes-support.js'
import { modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 6 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

/** What the model gave as its reasoning in each step of the longest task: the first in two pieces, the second made to look like markup. */
const FIRST = ['I should read ', 'the page first.']
const MARKUP = '<b>Not bold</b> <img src=x onerror=alert(1)> and a <script>window.thought=1</script> tag.'
const LAST = 'Checking the result against the ask.'
const ONE = 'A short thought before a plain answer.'
/** The line a step gets whose model thought and did not share its words: its word, and its note. */
const THOUGHT = 'Thought'
const NOTE = 'This connection does not share the model\'s reasoning.'

/** The reasoning, as the text of the disclosure of each step on the last card. */
const thoughtsOf = async (panel: Page): Promise<string[]> => ((await lastCard(panel))?.steps ?? []).map((step) => step.thinking)

/** After a launch on the same profile: opens the agent's panel, or null when it did not connect. */
async function reopen (run: ModelRun): Promise<Page | null> {
  await toggleAgent(run.app)
  const panel = await panelPage(run.app, AGENT_PANEL_URL)
  return (await connected(panel)) ? panel : null
}

/** Opens the `place`th conversation of the list, newest first. */
async function openConversation (panel: Page, place: number): Promise<void> {
  await panel.locator('#history').click()
  await panel.locator('#conversations .open').nth(place).click()
}

it('[app:builtin-ai-agent-shows-the-models-thinking-under-each-step] the reasoning a step gave is under that step on the task card, shut until the person opens it, as text and never markup, kept open as the card is drawn again, no part of the words or the answer, never sent back to the model, absent when empty, and kept across a restart', async () => {
  await runPhase('builtin-ai-agent-thinking', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    try {
      run = await launchModelsWithNode()
      const first = run
      await stubNativeDialogs(run.app)
      const userData = profileOf(run.app)
      const panel = await startAgent(run)

      // ---- 1. a model that gave empty reasoning shows nothing: the answer is the whole of it ----
      await run.reset()
      const empty: Script = { steps: [{ reasoning: '' }, { text: 'No thoughts to show.' }], stop: 'end', usage: { inputTokens: 100, outputTokens: 10 } }
      await queueScripts(run, [empty])
      await say(panel, 'Answer with nothing to think about')
      check('the answer is written and the box is open for a message again', await waitFor(async () => (await lastAnswer(panel)) === 'No thoughts to show.' && await panel.locator('#send').isVisible(), 30_000))
      check('and no card is drawn for it, and no disclosure', (await cardsOf(panel)).length === 0 && await panel.locator('.step-thinking').count() === 0)

      // ---- 2. a plain answer that was thought about is more than the answer: it gets a card, with the thought shut under its step ----
      await panel.locator('#new').click()
      await run.reset()
      await queueScripts(run, [thoughtFinal([ONE], 'A plain answer.')])
      await say(panel, 'Answer plainly, after a thought')
      const plain = await cardIn(panel, 'done')
      check(`its card holds the one step with the thought, shut (${JSON.stringify(plain)})`, plain?.heading === 'Done in 1 step' && plain.steps.length === 1 && plain.steps[0]?.thinking === ONE && plain.steps[0].thinkingLabel === 'Thinking' && plain.steps[0].thinkingOpen === false)
      check('the card does not say the answer\'s words again, and the thought is not drawn while it is shut', plain?.steps[0]?.text === '' && !(await panel.locator('#messages .step-thinking-text').first().isVisible()))
      check('and the answer is the words alone', await waitFor(async () => (await lastAnswer(panel)) === 'A plain answer.', 20_000))

      // ---- 3. a task of three steps, each thinking before it acts ----
      await panel.locator('#new').click()
      await run.reset()
      await queueScripts(run, [thoughtStep('call-1', FIRST, 'Reading.'), thoughtStep('call-2', [MARKUP], 'Checking.', 4000), thoughtFinal([LAST], 'All done.')])
      await say(panel, 'Read the page and check it')
      check('the first step is on the card with its reasoning, shut, while the second is being written', await waitFor(async () => {
        const card = await lastCard(panel)
        return card?.state === 'running' && card.steps.length === 1 && card.steps[0]?.thinking === FIRST.join('') && card.steps[0].thinkingOpen === false
      }, 30_000))
      const shut = panel.locator('#messages .task .step-thinking-text').first()
      check('the reasoning is not drawn while it is shut', !(await shut.isVisible()))
      await panel.locator('#messages .task .step-thinking > summary').first().click()
      check('and it is drawn once the person opens it', await waitFor(async () => (await lastCard(panel))?.steps[0]?.thinkingOpen === true && await shut.isVisible(), 20_000))

      const done = await cardIn(panel, 'done')
      check(`the card ends with the three steps, each with its words and the reasoning it gave (${JSON.stringify(done?.steps.map((step) => [step.label, step.text, step.thinking]))})`,
        done?.heading === 'Done in 3 steps' && done.steps.map((step) => step.text).join('|') === 'Reading.|Checking.|All done.' && (await thoughtsOf(panel)).join('|') === [FIRST.join(''), MARKUP, LAST].join('|'))
      check('the step the person opened is still open after the card was drawn again for two more steps, and the others are shut', (await lastCard(panel))?.steps.map((step) => step.thinkingOpen).join() === 'true,false,false')
      check('the reasoning is text: markup in it is shown as it was written and makes no element and runs nothing', await panel.evaluate(() => {
        const texts = [...document.querySelectorAll('.step-thinking-text')]
        return texts.length === 3 && texts.every((each) => each.childElementCount === 0) && (window as unknown as { thought?: number }).thought === undefined && document.querySelectorAll('#messages b, #messages img, #messages script').length === 0
      }))
      check('and the answer is the words of the last step alone, with none of the reasoning in it', await waitFor(async () => (await lastAnswer(panel)) === 'All done.', 20_000))

      const asks = (await modelWhen(run, 'a', (state) => state.requests.length >= 3)).requests
      check(`the model was asked once per step, the reasoning adding no message, with the tools it was offered each time (${JSON.stringify(asks.map((ask) => ask.messages))})`, asks.length === 3 && asks.map((ask) => ask.messages).join() === '1,3,5' && asks.every((ask) => ask.tools.join() === ALL_TOOLS))
      const sent = asks.map((ask) => ask.allText).join('\n')
      check('and no request carries any of the reasoning, though the words and the results of the steps before it are in the next', !['I should read', 'the page first', 'Not bold', 'onerror', 'Checking the result'].some((words) => sent.includes(words)) && (asks[1]?.allText.includes('Reading.') ?? false) && (asks[2]?.allText.includes('Checking.') ?? false))

      await panel.locator('#record-button').click()
      const recordText = (await panel.locator('#record').textContent()) ?? ''
      check('the Record view holds none of it', recordText.includes('Step 3') && !['I should read', 'Not bold', 'Checking the result', 'A short thought'].some((words) => recordText.includes(words)))
      await panel.locator('#record-button').click()

      // ---- 4. a restart keeps it, shut again ----
      await closeElectron(run.app, { keepProfile: true })
      run = await launchModelsWithNode({ reuse: userData, rig: first.rig })
      const back = await reopen(run)
      check('after the restart the panel opens', back !== null)
      const again = back as Page
      await openConversation(again, 0)
      check('the task the conversation shows still has the reasoning of each step, shut', await waitFor(async () => {
        const card = await lastCard(again)
        return card?.state === 'done' && (await thoughtsOf(again)).join('|') === [FIRST.join(''), MARKUP, LAST].join('|') && card.steps.every((step) => step.thinkingOpen === false)
      }, 30_000))
      await openConversation(again, 1)
      check('and so does the conversation with the plain answer', await waitFor(async () => (await lastCard(again))?.steps[0]?.thinking === ONE, 30_000))
      await openConversation(again, 2)
      await delay(ABSENCE_SETTLE_MS)
      check('and the one that gave empty reasoning still shows no card', (await cardsOf(again)).length === 0 && (await lastAnswer(again)) === 'No thoughts to show.')
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:builtin-ai-agent-says-a-step-whose-reasoning-was-not-shared] a step whose model thought and did not share its words (a reasoning item with no text) gets a plain line "Thought" with a dim note on the task card, with nothing to open, beside a step with reasoning to read; a plain answer thought about that way has no card; no request carries the line; the Record view holds none of it; and the conversation keeps it across a restart', async () => {
  await runPhase('builtin-ai-agent-thought-not-shared', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    try {
      run = await launchModelsWithNode()
      const first = run
      await stubNativeDialogs(run.app)
      const userData = profileOf(run.app)
      const panel = await startAgent(run)

      // ---- 1. a plain answer whose model did not share its thought: the answer is the whole of it, with no card ----
      await run.reset()
      await queueScripts(run, [thoughtFinal([''], 'A plain answer.')])
      await say(panel, 'Answer plainly')
      check('the answer is written and the box is open for a message again', await waitFor(async () => (await lastAnswer(panel)) === 'A plain answer.' && await panel.locator('#send').isVisible(), 30_000))
      check('and no card is drawn for it, so no line either', (await cardsOf(panel)).length === 0 && await panel.locator('.step-thought').count() === 0)

      // ---- 2. a task of three steps: the first and the last thought and did not share it, the middle one shared ----
      await panel.locator('#new').click()
      await run.reset()
      await queueScripts(run, [thoughtStep('call-1', [''], 'Reading.'), thoughtStep('call-2', ['Weighing it.'], 'Checking.'), thoughtFinal([''], 'All done.')])
      await say(panel, 'Read the page and check it')
      const done = await cardIn(panel, 'done')
      const lines = done?.steps.map((step) => step.thought === '' ? '-' : `${step.thought}: ${step.thoughtNote}`)
      check(`the card has the line under the first and the last step and none under the middle one (${JSON.stringify(lines)})`, done?.heading === 'Done in 3 steps' && lines?.join('|') === [`${THOUGHT}: ${NOTE}`, '-', `${THOUGHT}: ${NOTE}`].join('|'))
      check('the middle step keeps its disclosure, shut, with its reasoning, and the others have none', done?.steps.map((step) => `${step.thinkingLabel}/${step.thinking}`).join('|') === '/|Thinking/Weighing it.|/')
      check('the line is plain: nothing in it opens, and no disclosure is drawn for it', done?.steps.every((step) => !step.thoughtOpens) === true && await panel.locator('#messages .step-thinking').count() === 1)
      check('the words of each step are still its own', done?.steps.map((step) => step.text).join('|') === 'Reading.|Checking.|All done.')
      check('and the answer is the words of the last step alone', await waitFor(async () => (await lastAnswer(panel)) === 'All done.', 20_000))

      const asks = (await modelWhen(run, 'a', (state) => state.requests.length >= 3)).requests
      check(`the model was asked once per step with no message made of the thought (${JSON.stringify(asks.map((ask) => ask.messages))})`, asks.length === 3 && asks.map((ask) => ask.messages).join() === '1,3,5')
      check('and no request carries the line or its note', !asks.some((ask) => ask.allText.includes('does not share') || ask.allText.includes(THOUGHT)))
      await panel.locator('#record-button').click()
      const recordText = (await panel.locator('#record').textContent()) ?? ''
      check('the Record view holds none of it', recordText.includes('Step 3') && !recordText.includes('does not share') && !recordText.includes(THOUGHT))
      await panel.locator('#record-button').click()

      // ---- 3. a restart keeps the line ----
      await closeElectron(run.app, { keepProfile: true })
      run = await launchModelsWithNode({ reuse: userData, rig: first.rig })
      const back = await reopen(run)
      check('after the restart the panel opens', back !== null)
      const again = back as Page
      await openConversation(again, 0)
      check('the task the conversation shows still has the line under the same two steps and the reasoning of the other', await waitFor(async () => {
        const card = await lastCard(again)
        return card?.state === 'done' && card.steps.map((step) => step.thought === '' ? '-' : step.thoughtNote).join('|') === [NOTE, '-', NOTE].join('|') && card.steps[1]?.thinking === 'Weighing it.' && card.steps.every((step) => !step.thoughtOpens)
      }, 30_000))
      await openConversation(again, 1)
      await delay(ABSENCE_SETTLE_MS)
      check('and the plain answer still shows no card', (await cardsOf(again)).length === 0 && (await lastAnswer(again)) === 'A plain answer.')
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)

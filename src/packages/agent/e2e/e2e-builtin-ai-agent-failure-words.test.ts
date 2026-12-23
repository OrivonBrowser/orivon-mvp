// The card of a task of the agent that comes with the browser says why the task could not go on, in words read from the stored task: it is there after the panel is
// closed and opened again. The daily budget being used up is told from any other limit: a task refused for the budget says the budget is used up, and a task whose
// calls to the AI model the browser held back, because its page asked faster than the browser lets a page, says so and that trying again can work, never the budget.
// The bug report counts the failed tasks by how each ended, the budget apart from every other limit, and says nothing of what was asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-failure-words.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { describeFailure } from '../integration/answer.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { panelPage, panelPages, reportedAgent, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_PANEL_URL, connected, lastAnswer, say, reportedCounts } from './builtin-agent-support.js'
import { previewText, reportPageOf } from './builtin-agent-report-support.js'
import { LIMIT_ROW, cardIn, cardsOf, holdModelCallsBack, lastCard, letModelCallsThrough, openLimitPage, queueScripts, setDailyLimit, startAgent, toolStep } from './builtin-agent-task-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The tool steps queued for a task that calls its model as fast as it can. */
const FAST_STEPS = 102
const BUDGET_WORDS = describeFailure('budget')
const HELD_WORDS = describeFailure('limit')

/** Closes the agent's panel and opens it again, on the conversation it kept, as a person who came back to it does. */
async function reopened (run: ModelRun): Promise<Page | null> {
  await toggleAgent(run.app)
  if (!(await waitFor(() => panelPages(run.app, AGENT_PANEL_URL).length === 0, 30_000))) return null
  await toggleAgent(run.app)
  const panel = await panelPage(run.app, AGENT_PANEL_URL)
  if (!(await connected(panel))) return null
  await panel.locator('#history').click()
  await panel.locator('#conversations .open').first().click()
  return panel
}

it('[app:builtin-ai-agent-says-why-a-task-failed] a failed task\'s card says why in words kept with the task, also after the panel is opened again: the budget used up for the budget alone, and the browser holding calls back for a limit that is not the budget, and the report counts them apart', async () => {
  let run: ModelRun | undefined
  try {
    run = await launchModels({ scheme: 'light' })
    const launched = run
    await stubNativeDialogs(launched.app)
    await runPhase('the card of a failed task says why', async (check) => {
      const panel = await startAgent(launched)
      await launched.reset()
      await say(panel, 'script:plain')
      check('a first task is answered, which uses some of the day\'s tokens', await waitFor(async () => (await lastAnswer(panel)) === 'Hello, world' && !(await panel.locator('#stop').isVisible()), 30_000))

      // ---- 1. the day's budget is used up ----
      const page = await openLimitPage(launched)
      await setDailyLimit(page, '1')
      check('a limit of one token set on the entry is already passed', await waitFor(async () => /of 1 tokens used today$/.test((await page.locator(`${LIMIT_ROW} .budget-use`).textContent()) ?? ''), 30_000))
      await say(panel, 'Please do something')
      const spent = await cardIn(panel, 'failed')
      check('the card says the task failed with no step and that the budget is used up', spent?.heading === 'Failed after 0 steps' && spent.failure === BUDGET_WORDS, JSON.stringify([spent?.heading, spent?.failure]))
      check('and the passing line says the same', ((await panel.locator('#error').textContent()) ?? '') === BUDGET_WORDS)
      const back = await reopened(launched)
      check('the panel closes and opens again on the conversation', back !== null)
      const budgetCard = await lastCard(back as Page)
      check('the card still says it, read from the stored task, when the passing line is gone', budgetCard?.state === 'failed' && budgetCard.failure === BUDGET_WORDS && !(await (back as Page).locator('#error').isVisible()), JSON.stringify([budgetCard?.heading, budgetCard?.failure]))
      await setDailyLimit(await openLimitPage(launched), '')
      const open = await openLimitPage(launched)
      check('a limit taken off again is no limit', await waitFor(async () => ((await open.locator(`${LIMIT_ROW} .budget-use`).textContent()) ?? '').endsWith('(no limit)'), 30_000))

      // ---- 2. the agent's page calls its model faster than the browser lets a page ----
      // A bucket holds 64 calls and gains 8 a second. A task empties it by itself only when its steps come faster than about twenty a second, which a machine under
      // load does not reach (about three a second measured), so the agent's own page keeps it empty while the task asks; a step that finds a call to spare goes on
      // to the next, which finds none. The scripts are tool steps, so a task that gets through once is not ended by an answer.
      await launched.reset()
      await delay(2000)
      await queueScripts(launched, Array.from({ length: FAST_STEPS }, (_, index) => toolStep(`call-${String(index + 1)}`, 'Working.')))
      let panel2 = back as Page
      await panel2.locator('#new').click()
      await holdModelCallsBack(launched)
      await say(panel2, 'Carry on with that again')
      await waitFor(async () => (await lastCard(panel2))?.state !== undefined && !['running', 'paused'].includes((await lastCard(panel2))?.state ?? 'running'), 120_000)
      const held = await lastCard(panel2)
      await letModelCallsThrough(launched)
      // The scripts the task left unused are put away: the next message would take the first of them.
      await queueScripts(launched, [])
      const steps = held?.steps.length ?? 0
      check('a task whose calls the browser held back ends failed, and the card says how far it got and that the browser held its calls back', held?.state === 'failed' && held.heading === `Failed after ${String(steps)} steps` && steps < FAST_STEPS - 1 && held.failure === HELD_WORDS, JSON.stringify([held?.state, held?.heading, held?.failure]))
      check('and not that the budget is used up', held?.failure.includes('budget') === false && HELD_WORDS.includes('Trying again can work'))
      check('the passing line says the same', ((await panel2.locator('#error').textContent()) ?? '') === HELD_WORDS)
      const again = await reopened(launched)
      check('the panel closes and opens again on the conversation', again !== null)
      panel2 = again as Page
      const heldCards = await cardsOf(panel2)
      check('the card of the conversation says the browser held the calls back', heldCards.length === 1 && heldCards[0]?.state === 'failed' && heldCards[0].failure === HELD_WORDS, JSON.stringify(heldCards.map((card) => [card.state, card.failure])))

      // ---- 3. trying again can work ----
      await delay(2000)
      await launched.reset()
      await say(panel2, 'script:plain')
      check('a message sent a moment later is answered', await waitFor(async () => (await lastAnswer(panel2)) === 'Hello, world' && !(await panel2.locator('#stop').isVisible()), 60_000), JSON.stringify([await lastCard(panel2), await panel2.locator('#error').textContent()]))

      // ---- 4. the report counts them apart ----
      let seen: unknown
      check('the report counts the two failed tasks by how each ended, the budget apart', await waitFor(async () => {
        const tasks = (await reportedCounts(launched.app, launched.chrome)).tasks
        seen = tasks
        const failures = tasks?.failures
        return tasks?.failed === 2 && failures?.['budget'] === 1 && failures['limit'] === 1 && Object.keys(failures).length === 2
      }, 30_000), JSON.stringify(seen))
      const reportPage = reportPageOf(launched.app)
      const preview = reportPage === undefined ? '' : await previewText(reportPage)
      check('and says nothing of what was asked', preview !== '' && !preview.includes('Carry on with that again') && !preview.includes('Please do something'))
      check('no native message box was opened', (await noNativeDialogs(launched.app)).length === 0)
    })
  } finally {
    await run?.close().catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS * 3)

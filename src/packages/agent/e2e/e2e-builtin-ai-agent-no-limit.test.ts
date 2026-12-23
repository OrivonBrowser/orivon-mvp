// The AI agent that comes with the browser has no limit on a task unless the person sets one: a task whose requests together used more than 200,000 tokens
// in a day and 3,000,000 in the task is not stopped and ends done, the entry in Integrations states that use with no limit, a number the person sets there
// stops the next task at that number with the words that say where to change it, and taking the number off lets the agent work again. The report states the agent's budget as no limit and whether the person set it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-no-limit.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { describeFailure } from '../integration/answer.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { readReportPreview } from '../../../../test/support/report-preview.js'
import { say } from './builtin-agent-support.js'
import { LIMIT_ROW, cardIn, finalStep, openLimitPage, queueScripts, setDailyLimit, startAgent, toolStep } from './builtin-agent-task-support.js'
import type { Script } from './builtin-agent-task-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** What each of the first five steps of the long task reports it used: together, more than a day's default budget and more than 3,000,000. */
const BIG_INPUT = 700_000

/** A step that asks for a tool and reports a large request. */
const costly = (id: string): Script => ({ ...toolStep(id, 'Still working.'), usage: { inputTokens: BIG_INPUT, outputTokens: 10 } })

const BUDGET_WORDS = describeFailure('budget')

const useOf = async (page: Page): Promise<string> => (await page.locator(`${LIMIT_ROW} .budget-use`).textContent()) ?? ''
const tokensUsed = (use: string): number => Number(/^([\d,]+) /.exec(use)?.[1]?.replace(/,/g, '') ?? Number.NaN)

it('[app:builtin-ai-agent-has-no-limit-on-a-task-unless-set] a task that uses more than 200,000 tokens a day and 3,000,000 in a task is not stopped, a limit the person sets stops the next task with words that say where to change it, and taking it off lets the agent work again', async () => {
  let run: ModelRun | undefined
  try {
    run = await launchModels({ scheme: 'light' })
    const launched = run
    await stubNativeDialogs(launched.app)
    await runPhase('the built-in agent is stopped by no limit of its own', async (check) => {
      const panel = await startAgent(launched)
      await launched.reset()

      // ---- 1. a task that uses well beyond 200,000 tokens a day and 3,000,000 a task ----
      await queueScripts(launched, [...Array.from({ length: 5 }, (_, index) => costly(`call-${String(index + 1)}`)), finalStep('All done.')])
      await say(panel, 'Do a long piece of work')
      const long = await cardIn(panel, 'done', 90_000)
      const tokens = tokensUsed(long?.tokens ?? '')
      check(`the task is not stopped: it ends done after its six steps (${long?.heading ?? ''})`, long?.state === 'done' && long.heading === 'Done in 6 steps' && long.steps.length === 6, JSON.stringify([long?.state, long?.heading]))
      check(`its card counts what it used, more than 3,000,000 (${long?.tokens ?? ''})`, tokens > 3_000_000 && tokens === 5 * (BIG_INPUT + 10) + 110, long?.tokens)
      check('no failure words are under it', long?.failure === '')

      const free = await openLimitPage(launched)
      const freeUse = await useOf(free)
      check(`the agent's entry states the day's use with no limit, more than 200,000 (${freeUse})`, tokensUsed(freeUse) === tokens && freeUse === `${tokens.toLocaleString('en-US')} tokens used today (no limit)`)
      check('and its box is empty, says "No limit" and has no refusal beside it', await free.locator(`${LIMIT_ROW} .budget-input`).inputValue() === '' && await free.locator(`${LIMIT_ROW} .budget-input`).getAttribute('placeholder') === 'No limit' && await free.locator(`${LIMIT_ROW} .budget-refused`).count() === 0)

      // ---- 2. a limit the person sets stops the next task, and the words say where to change it ----
      await panel.locator('#new').click()
      await setDailyLimit(free, String(tokens + 300))
      check('a limit of 300 tokens more than the day has used is set on the entry', await waitFor(async () => (await useOf(free)) === `${tokens.toLocaleString('en-US')} of ${(tokens + 300).toLocaleString('en-US')} tokens used today`, 30_000))
      await queueScripts(launched, Array.from({ length: 6 }, (_, index) => toolStep(`limit-${String(index + 1)}`, 'Going on.')))
      await say(panel, 'Keep working')
      const stopped = await cardIn(panel, 'failed', 60_000)
      check(`the task stops at the person's limit, after the steps it left room for (${stopped?.heading ?? ''})`, stopped?.heading === 'Failed after 3 steps' && stopped.tokens === '330 tokens', JSON.stringify([stopped?.heading, stopped?.tokens]))
      check('and its words say the limit was the person\'s and name where to change it', stopped?.failure === BUDGET_WORDS && BUDGET_WORDS.includes('You can change it in the agent\'s entry under Integrations'), stopped?.failure)
      check('the passing line says the same', await waitFor(async () => ((await panel.locator('#error').textContent()) ?? '') === BUDGET_WORDS, 20_000))
      await queueScripts(launched, [])
      const capped = await openLimitPage(launched)
      check('the entry counts the refusal beside the use', (await capped.locator(`${LIMIT_ROW} .budget-refused`).textContent()) === '1 call refused today for the limit', await capped.locator(`${LIMIT_ROW} .budget-refused`).count() === 0 ? '' : await capped.locator(`${LIMIT_ROW} .budget-refused`).textContent() ?? '')

      // ---- 3. the person takes the limit off, and the agent works again ----
      await setDailyLimit(capped, '')
      check('an emptied box is no limit again', await waitFor(async () => (await useOf(capped)).endsWith('tokens used today (no limit)'), 30_000))
      await panel.locator('#new').click()
      await queueScripts(launched, [costly('again-1'), finalStep('Finished again.')])
      await say(panel, 'Go on from there')
      const again = await cardIn(panel, 'done', 60_000)
      check(`the next task runs to its end (${again?.heading ?? ''})`, again?.state === 'done' && again.heading === 'Done in 2 steps', JSON.stringify([again?.state, again?.heading]))

      // ---- 4. the report states no limit and that the person set it ----
      await launched.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
      check('the report opens', await waitFor(() => launched.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed())))
      const report = launched.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
      await report.waitForSelector('#report-what')
      let metered: Array<Record<string, unknown>> = []
      check('and states the agent\'s use with no limit beside it, a refusal counted, and that the person set it', await waitFor(async () => {
        const { report: body } = await readReportPreview<{ diagnostics?: { browser?: { metered?: Array<Record<string, unknown>> } } | null }>(report)
        metered = body?.diagnostics?.browser?.metered ?? []
        return metered.some((entry) => entry['kind'] === 'integration' && entry['budget'] === 'no limit' && entry['refused'] === 1 && entry['figure'] === 'set' && typeof entry['used'] === 'number' && entry['used'] > tokens)
      }, 30_000), JSON.stringify(metered))
      check('no native message box was opened', (await noNativeDialogs(launched.app)).length === 0)
    })
  } finally {
    await run?.close().catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS * 3)

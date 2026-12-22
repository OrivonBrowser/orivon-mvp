// The AI agent that comes with the browser has no daily limit until the person sets one: the question that first asks what it may use shows the
// limit box empty, with words that say an empty box is no limit; its calls to the person's AI model are counted all the same and never refused for the
// day's use; the entry in Integrations shows the day's use with "(no limit)" and an empty box; a number set there caps the agent at once, a cleared box
// takes the cap off again, and the report states no limit beside the use.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-builtin-ai-agent-limit.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { entryPath, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readAmounts, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { panelPage, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_PANEL_URL, AGENT_ROW, connected, lastAnswer, messagesOf, pressAgentSwitch, say } from './builtin-agent-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const LIMIT = '#section-uses li.budget'

/** The messages the agent has written so far. */
const answersOf = async (panel: Page): Promise<number> => (await messagesOf(panel)).filter((message) => message.who.startsWith('Agent')).length

/** One more message to the agent, waited for until the agent has written one more answer and its Stop button is gone. */
async function sayAndWaitForAnswer (panel: Page, text: string): Promise<boolean> {
  const before = await answersOf(panel)
  await say(panel, text)
  return await waitFor(async () => (await answersOf(panel)) > before && !(await panel.locator('#stop').isVisible()), 60_000)
}

/** The agent's limit row on its entry in Integrations, read as the person reads it: the page is loaded again, as it draws the day's use when it loads. */
async function limitRow (run: ModelRun): Promise<{ page: Page, use: string, refused: string, box: string, placeholder: string | null, after: string }> {
  const page = await openIntegrations(run.app, run.chrome, entryPath(AGENT_ROW))
  await page.reload()
  await page.waitForLoadState('load')
  const row = page.locator(LIMIT)
  await row.waitFor()
  return {
    page,
    use: (await row.locator('.budget-use').textContent()) ?? '',
    refused: (await row.locator('.budget-refused').count()) === 0 ? '' : (await row.locator('.budget-refused').textContent()) ?? '',
    box: await row.locator('.budget-input').inputValue(),
    placeholder: await row.locator('.budget-input').getAttribute('placeholder'),
    after: (await row.locator('.budget-after').textContent()) ?? ''
  }
}

async function setLimit (page: Page, text: string): Promise<void> {
  const row = page.locator(LIMIT)
  await row.locator('.budget-input').fill(text)
  const set = row.getByRole('button', { name: /^Set the daily limit/ })
  await waitFor(async () => await set.isEnabled())
  await set.click()
}

const tokensUsed = (use: string): number => Number(/^([\d,]+) /.exec(use)?.[1]?.replace(/,/g, '') ?? Number.NaN)

it('[app:builtin-ai-agent-has-no-daily-limit-unless-set] the built-in agent starts with no daily limit and an empty box, counts its use, is capped by a number set on its entry and uncapped by clearing the box, and the report states no limit', async () => {
  let run: ModelRun | undefined
  try {
    run = await launchModels({ scheme: 'light' })
    const launched = run
    await stubNativeDialogs(launched.app)
    await runPhase('the built-in agent has no daily limit unless the person sets one', async (check) => {
      await pressAgentSwitch(launched.app, launched.chrome)
      await toggleAgent(launched.app)
      const asked = await waitQuestion(launched.app)
      await asked.waitForSelector('.q:not(.arming)')
      const boxes = await readAmounts(asked)
      check('the first question shows one limit box, empty, with the words that say an empty box is no limit', boxes.length === 1 && boxes[0]?.before === 'Up to' && boxes[0].value === '' && boxes[0].after === 'tokens a day (empty means no limit)', JSON.stringify(boxes))
      check('and the box shows "No limit" where the number would be', await asked.locator('.q-amount-input').getAttribute('placeholder') === 'No limit')
      await answerQuestion(launched.app, 'Allow')
      const panel = await panelPage(launched.app, AGENT_PANEL_URL)
      check('the panel connects to its hidden page', await connected(panel))

      await launched.reset()
      await say(panel, 'script:plain')
      check('the first answer is written', await waitFor(async () => (await lastAnswer(panel)) === 'Hello, world' && !(await panel.locator('#stop').isVisible()), 30_000))

      const none = await limitRow(launched)
      const first = tokensUsed(none.use)
      check(`the entry states the day's use with no limit (${none.use})`, first > 0 && none.use === `${first.toLocaleString('en-US')} tokens used today (no limit)`)
      check(`and the box is empty, says "No limit", and says what empty means (${none.after})`, none.box === '' && none.placeholder === 'No limit' && none.after === 'tokens a day (empty means no limit)')

      await setLimit(none.page, '100')
      check('a number set on the entry caps the agent at once', await waitFor(async () => (await none.page.locator(`${LIMIT} .budget-use`).textContent()) === `${first.toLocaleString('en-US')} of 100 tokens used today`))
      await say(panel, 'script:plain')
      check('the next call is refused in words for the limit', await waitFor(async () => ((await panel.locator('#error').textContent()) ?? '').includes('is used up'), 30_000))
      const capped = await limitRow(launched)
      check(`and counted, with the day's use unchanged (${capped.refused})`, capped.refused === '1 call refused today for the limit' && tokensUsed(capped.use) === first)

      await setLimit(capped.page, '')
      check('clearing the box takes the cap off again', await waitFor(async () => (await capped.page.locator(`${LIMIT} .budget-use`).textContent()) === `${first.toLocaleString('en-US')} tokens used today (no limit)`))
      await launched.reset()
      check('and the agent is answered again', await sayAndWaitForAnswer(panel, 'script:plain') && (await lastAnswer(panel)) === 'Hello, world')
      const again = await limitRow(launched)
      const second = tokensUsed(again.use)
      check(`with the second use counted on top of the first (${again.use})`, second > first && again.use === `${second.toLocaleString('en-US')} tokens used today (no limit)` && again.box === '')

      await setLimit(again.page, '1,000,000')
      check('a number set again caps it again, with the use kept', await waitFor(async () => (await again.page.locator(`${LIMIT} .budget-use`).textContent()) === `${second.toLocaleString('en-US')} of 1,000,000 tokens used today`))
      await setLimit(again.page, '')
      check('and clearing it once more takes the cap off', await waitFor(async () => (await again.page.locator(`${LIMIT} .budget-use`).textContent()) === `${second.toLocaleString('en-US')} tokens used today (no limit)`))

      await launched.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
      check('the report opens', await waitFor(() => launched.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed())))
      const report = launched.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
      await report.waitForSelector('#report-what')
      let metered: Array<Record<string, unknown>> = []
      check('and states the agent\'s use with no limit beside it, as a kind and numbers', await waitFor(async () => {
        const body = JSON.parse((await report.locator('#report-preview').textContent()) ?? '{}') as { diagnostics?: { browser?: { metered?: Array<Record<string, unknown>> } } | null }
        metered = body.diagnostics?.browser?.metered ?? []
        return metered.some((entry) => entry['kind'] === 'integration' && entry['budget'] === 'no limit' && entry['used'] === second && entry['refused'] === 1)
      }), JSON.stringify(metered))
      check('no native message box was opened', (await noNativeDialogs(launched.app)).length === 0)
    })
  } finally {
    await run?.close().catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS * 2)

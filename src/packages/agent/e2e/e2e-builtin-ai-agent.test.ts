// over the scripted models of test/apps/integrations/scripted-model/. It is the agent in use in a fresh profile and runs only once AI agents are on. It holds
// the uses that only read from the start and asks nothing when its panel opens. A request from either page to this computer reaches nothing, a message is one
// LLM_0_1 request whose answer is shown as the model writes it, and Stop ends that request at the model. Its conversations are listed in the panel, survive a
// restart, are counted in the report (never their words) and go with "Delete its data" on its Integrations page, leaving what the person allowed in place.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { AGENT_NAME } from '../integration/declaration.js'
import { MAX_CONVERSATIONS } from '../integration/bounds.js'
import { waitOverlay } from '../../../../test/support/auth-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { openIntegrations, entryPath, pressArmed } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { storedSetting } from '../../../../test/integrations/ai-agent-support.js'
import { hostPages, live, panelPage, reportedAgent, sidePanel, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_HOST_URL, AGENT_PANEL_URL, AGENT_PRINCIPAL, AGENT_ROW, connected, lastAnswer, messagesOf, pressAgentSwitch, say, startCounter, tryToReach, reportedCounts } from './builtin-agent-support.js'
import { CHANGES, READS, launchModelsWithNode } from './builtin-agent-codes-support.js'
import { READ_TOOLS } from './builtin-agent-task-support.js'
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import { modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

const row = (page: Page) => page.locator('.irow', { hasText: AGENT_NAME })

it('[app:builtin-ai-agent-is-added-with-only-what-reads] the agent is added with the browser, is the one in use, holds the uses that only read and none that writes, asks nothing when its panel first opens, and runs only once AI agents are on', async () => {
  await runPhase('builtin-ai-agent-first-run', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    try {
      run = await launchModelsWithNode()
      const { app, chrome } = run
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      const page = await openIntegrations(app, chrome, '/type/ai-agent')
      check('the AI agent list shows it as the one in use', await waitFor(async () => await row(page).locator('.default-badge').isVisible().catch(() => false), 20_000))
      check('and AI agents are off, with no host of it running', storedSetting(userData, 'ai.agent') !== true && !(await seamRaw<string[]>(app, 'live')).includes(AGENT_PRINCIPAL))

      const entry = await openIntegrations(app, chrome, entryPath(AGENT_ROW))
      const rows = entry.locator('#section-uses li').filter({ has: entry.locator('.switch') })
      await rows.first().waitFor()
      const started = await rows.evaluateAll((items) => items.map((item) => ({ text: `${item.getAttribute('title') ?? ''} ${item.textContent ?? ''}`.replace(/\s+/g, ' '), on: item.querySelector('.switch')?.getAttribute('aria-checked') === 'true' })))
      check(`a use that only reads is on, and each that changes a name, keeps files or publishes is off (${JSON.stringify(started)})`,
        READS.every((words) => started.filter((each) => each.text.includes(words)).every((each) => each.on)) &&
        CHANGES.every((words) => started.filter((each) => each.text.includes(words)).every((each) => !each.on)) && started.some((each) => each.on) && started.some((each) => !each.on))

      await pressAgentSwitch(app, chrome)
      check('the switch is on once pressed', await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000))
      check('no host of the agent starts for the switch alone', !(await seamRaw<string[]>(app, 'live')).includes(AGENT_PRINCIPAL))
      await toggleAgent(app)
      const panel = await panelPage(app, AGENT_PANEL_URL)
      check('its panel opens with no question', await connected(panel))
      await run.reset()
      await say(panel, 'script:plain')
      check('and a message is answered by the model', await waitFor(async () => (await lastAnswer(panel)) === 'Hello, world', 30_000))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:builtin-ai-agent-runs-sealed-from-files-pinned-in-the-browser] [app:builtin-ai-agent-answers-through-the-model-code-and-stop-ends-it] [app:builtin-ai-agent-keeps-bounded-conversations-and-deletes-with-its-data] as it is added the agent is offered the tools of the groups that read and reaches nothing but the model code, streams an answer that Stop ends at the model, keeps its conversations across a restart, reports counts and never words, and loses them with Delete its data', async () => {
  await runPhase('builtin-ai-agent-runs', async (record) => {
    const check = printing(record)
    let run: ModelRun | undefined
    const counter = await startCounter()
    try {
      run = await launchModelsWithNode()
      const first = run
      const chrome = run.chrome
      await stubNativeDialogs(run.app)
      const userData = profileOf(run.app)
      await pressAgentSwitch(run.app, chrome)
      expect(await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000)).toBe(true)

      // ---- 1. the panel opens, and the host runs from the site's pinned files ----
      await toggleAgent(run.app)
      const panel = await panelPage(run.app, AGENT_PANEL_URL)
      check('the panel opens with no question', await connected(panel))
      check('the agent has a host of its own, one hidden page and one panel', await waitFor(async () => (await seamRaw<string[]>(run!.app, 'live')).includes(AGENT_PRINCIPAL) && (await seamRaw<Array<{ url: string }>>(run!.app, 'hosts')).filter((host) => host.url === AGENT_HOST_URL).length === 1, 30_000))
      const reported = await reportedAgent(run.app, chrome)
      check('and that the agent in use is the one declared as `agent`', reported.inUse === 'agent' && reported.switchOn)

      // ---- 2. the pages reach nothing ----
      await tryToReach(panel, counter.port)
      const hidden = run.app.windows().find((window) => window.url() === AGENT_HOST_URL && !window.isClosed())
      if (hidden !== undefined) await tryToReach(hidden, counter.port)
      await delay(ABSENCE_SETTLE_MS * 2)
      const reached = counter.paths()
      check(`nothing the panel${hidden === undefined ? '' : ' or the hidden page'} tries reaches a server on this computer (${JSON.stringify(reached)})`, reached.length === 0)
      await fetch(`http://127.0.0.1:${String(counter.port)}/control`)
      check('and the server does see a request that is made to it', counter.paths().join() === '/control')

      // ---- 3. a message is one request of LLM_0_1, answered as the model writes it ----
      await run.reset()
      await say(panel, 'script:plain')
      check('the answer is the scripted line', await waitFor(async () => (await lastAnswer(panel)) === 'Hello, world', 30_000))
      const asked = (await modelWhen(run, 'a', (state) => state.requests.length >= 1)).requests[0]
      check(`the model got one request: the person's words, the agent's instructions, the conversation, and the tools of its workspace and of the groups that read, which are the ones the question started with on (${JSON.stringify(asked)})`,
        asked?.last === 'script:plain' && asked.messages === 1 && asked.tools.join() === READ_TOOLS && asked.images === 0 && asked.instructions > 0 && typeof asked.conversationId === 'string' && asked.conversationId.length > 0)
      await say(panel, 'script:slow')
      check('the next answer is shown while it is still being written', await waitFor(async () => (await lastAnswer(panel)) === 'First' && await panel.locator('#stop').isVisible(), 20_000))
      check('and is whole when the model has finished', await waitFor(async () => (await lastAnswer(panel)) === 'First second' && !(await panel.locator('#stop').isVisible()), 30_000))
      const second = (await modelWhen(run, 'a', (state) => state.requests.length >= 2)).requests[1]
      check('the second request carries the conversation so far, under the same conversation id', second?.messages === 3 && second.conversationId === asked?.conversationId)

      // ---- 4. Stop ends the request at the model ----
      const withdrawn = (await run.state('a')).cancelled.length
      await say(panel, 'script:hang')
      check('an answer that stops writing is shown as far as it came', await waitFor(async () => (await lastAnswer(panel)) === 'Starting' && await panel.locator('#stop').isVisible(), 20_000))
      await panel.locator('#stop').click()
      check('Stop ends it: the box takes a message again and the answer reads as stopped', await waitFor(async () => !(await panel.locator('#stop').isVisible()) && (await messagesOf(panel)).at(-1)?.who === 'Agent (stopped)', 20_000))
      const ended = await modelWhen(run, 'a', (state) => state.cancelled.length > withdrawn && state.left.length >= 3)
      check(`and the model was told to stop (${JSON.stringify([ended.cancelled, ended.left])})`, ended.cancelled.length === withdrawn + 1)

      // ---- 5. the conversation is kept, listed and counted ----
      await panel.locator('#history').click()
      check('the panel lists the conversation under its first words', await waitFor(async () => await panel.locator('#conversations li').count() === 1 && ((await panel.locator('#conversations .title').first().textContent()) ?? '') === 'script:plain', 20_000))
      check(`and says how much is kept against what it may keep`, await waitFor(async () => ((await panel.locator('#usage').textContent()) ?? '').startsWith(`1 of ${String(MAX_CONVERSATIONS)} conversations`), 20_000))
      const counted = await reportedCounts(run.app, chrome)
      check(`the report counts it (${JSON.stringify(counted)})`, counted.conversations === 1 && (counted.storageBytes ?? 0) > 0)
      const report = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
      const preview = report === undefined ? '' : ((await report.locator('#report-preview').textContent()) ?? '')
      check('and never says what was written', preview !== '' && !preview.includes('script:plain') && !preview.includes('Hello, world') && !preview.includes('Starting'))

      // ---- 6. a restart keeps it, and does not ask again ----
      await closeElectron(first.app, { keepProfile: true })
      run = await launchModelsWithNode({ reuse: userData, rig: first.rig })
      await toggleAgent(run.app)
      const back = await panelPage(run.app, AGENT_PANEL_URL)
      check('after a restart the panel opens with no question', await connected(back))
      await back.locator('#history').click()
      check('and the conversation is still listed', await waitFor(async () => await back.locator('#conversations li').count() === 1, 20_000))
      await back.locator('#conversations .open').first().click()
      check('opening it shows what was said', await waitFor(async () => (await messagesOf(back)).map((message) => message.text).join('|').includes('Hello, world'), 20_000))

      // ---- 7. Delete its data: the conversations go, what the person allowed stays ----
      const detail = await openIntegrations(run.app, run.chrome, entryPath(AGENT_ROW))
      await detail.getByRole('button', { name: 'Delete its data' }).click()
      await pressArmed(detail.getByRole('button', { name: 'Press again to delete its data' }))
      check('its host ends', await waitFor(async () => !(await seamRaw<string[]>(run!.app, 'live')).includes(AGENT_PRINCIPAL), 30_000))
      const overlay = await waitOverlay(run.app, 'side-panel')
      await overlay.waitForSelector('.sp-notice:not([hidden])')
      check('and the entry says what it kept was deleted', await waitFor(async () => ((await overlay.locator('.sp-notice-text').textContent()) ?? '').includes('was deleted'), 20_000))
      await overlay.locator('.sp-notice-link').click()
      const fresh = await panelPage(run.app, AGENT_PANEL_URL)
      check('it starts again with no question', await connected(fresh))
      await fresh.locator('#history').click()
      check('and keeps no conversation', await waitFor(async () => await fresh.locator('#conversations li').count() === 0 && await fresh.locator('#none').isVisible(), 20_000))
      check('the report counts none', await waitFor(async () => (await reportedCounts(run!.app, run!.chrome)).conversations === 0, 20_000))
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await run?.close().catch(() => {})
      await counter.close()
    }
  })
}, TEST_TIMEOUT_MS)

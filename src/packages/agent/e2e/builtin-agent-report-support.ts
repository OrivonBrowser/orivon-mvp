// What the specs of the AI agent's record and its section of the bug report share: one scripted task (a read of the node, a plan the person refuses, an
// answer) whose every word is distinctive so a report can be searched for it, and the report page read back through the window.
import type { ElectronApplication, Page } from 'playwright'
import { answerQuestion } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { NOTE, WHY, allowComposedRead, callStep, newCard, planCard } from './builtin-agent-codes-support.js'
import type { CodesRun } from './builtin-agent-codes-support.js'
import { cardsOf, finalStep, queueScripts } from './builtin-agent-task-support.js'
import type { Card } from './builtin-agent-task-support.js'
import { messagesOf, say } from './builtin-agent-support.js'
import { addConnection, placeFirst } from '../../../../test/integrations/model-provider-support.js'
import { startModelServer } from '../../../../test/integrations/model-server.js'
import type { ModelServer } from '../../../../test/integrations/model-server.js'
import { ORIGIN, seam } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { profileOf } from '../../../../test/web3/app-update-support.js'

/** The words of the person's message, of the agent's step between its calls, and of its answer. */
export const ASKED = 'Please fetch the heliotrope note and keep a copy of it'
export const STEP_WORDS = 'Reading the heliotrope note now.'
export const ANSWER = 'The heliotrope note was read, and no copy was kept.'

/** A short message answered by a connection, and the words of a message far longer than the bound on an included task. */
export const PLAIN = 'Say one short thing about the lighthouse keeper'
export const LONG = 'a long heliotrope message '.repeat(300)

/** Every word of the task that must stay out of a report the person did not add it to. */
export const TASK_WORDS = [ASKED, STEP_WORDS, ANSWER, 'heliotrope', NOTE, WHY, 'lighthouse']

/** Runs the scripted task: the model reads the note from the node, declares a plan to keep it, the person answers Not now, and the model answers. */
export async function runReportTask (launched: CodesRun, panel: Page, message = ASKED): Promise<Card | undefined> {
  const { run, docs } = launched
  await run.reset()
  await queueScripts(run, [
    callStep('read-1', 'IPFS_0_2__get', { cid: docs, path: 'note.txt' }, STEP_WORDS),
    callStep('plan-1', 'plan', { steps: [{ code: 'IPFS_0_2', function: 'add', why: WHY }] }, 'Planning.'),
    finalStep(ANSWER)
  ])
  const before = (await cardsOf(panel)).length
  await say(panel, message)
  await allowComposedRead(run, panel)
  await planCard(run.app)
  await answerQuestion(run.app, 'Not now')
  return await newCard(panel, before, 'done')
}

/** The open bug report page, or undefined. */
export const reportPageOf = (app: ElectronApplication): Page | undefined =>
  app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())

/** The report page's preview as text, once main has built it. */
export async function previewText (page: Page): Promise<string> {
  let text = ''
  await waitFor(async () => { text = (await page.locator('#report-preview').textContent()) ?? ''; return text.trim() !== '' }, 30_000)
  return text
}

/** Sends `text` and waits until the agent has written its answer: two messages more than before, and its Stop button gone. */
export async function sayAndWait (panel: Page, text: string): Promise<void> {
  const before = (await messagesOf(panel)).length
  await say(panel, text)
  await waitFor(async () => (await messagesOf(panel)).length >= before + 2 && !(await panel.locator('#stop').isVisible()), 60_000)
}

/** A connection to a fixture service that speaks Ollama's format and lists a model that calls tools, put first among the rows that answer the AI model, so the agent's next requests are asked of it and the record of model calls holds them. */
export async function useFixtureModel (run: ModelRun): Promise<{ readonly server: ModelServer, readonly connectionId: string }> {
  const server = await startModelServer({ flavor: 'ollama' })
  const connection = await addConnection(run.app, { kind: 'ollama', name: 'Fixture Ollama', baseUrl: server.baseUrl })
  await placeFirst(run.app)
  // The package's page took the tab in front; it is closed, so the report and the panel stay where they were.
  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.close') })
  return { server, connectionId: connection.id }
}

/** Puts the scripted model `a` back first among the rows that answer the AI model, ahead of a connection added after it. */
export async function placeScriptedFirst (run: ModelRun): Promise<void> {
  const entry = readInstalledEntries(profileOf(run.app)).find((each) => each.id === `${ORIGIN}#a`)
  const placed = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', `${ORIGIN}#a`, entry?.key ?? '', 0)
  if (!placed.ok) throw new Error(`copy a was not placed first: ${JSON.stringify(placed)}`)
}

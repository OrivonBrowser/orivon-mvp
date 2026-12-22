// What the specs of the built-in agent's tools made from codes share: a launch with a fixture that stands in for the IPFS node (the site of the scripted
// models is read through it, so it holds that too), the first question answered with some of its rows switched off, the scripts that call a tool by name,
// and the plan card read back through the page.
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { scriptedModelBundle } from '../../../../test/apps/integrations/scripted-model/site.mjs'
import { answerQuestion, readQuestion, waitQuestion } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { panelPage, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { storedSetting } from '../../../../test/integrations/ai-agent-support.js'
import { AGENT_PANEL_URL, connected, pressAgentSwitch } from './builtin-agent-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { LaunchOptions, ModelRun } from '../../../../test/integrations/model-support.js'
import { cardsOf, switchEverythingOn } from './builtin-agent-task-support.js'
import type { Card, Script } from './builtin-agent-task-support.js'

export const NOTE = 'a note the agent keeps for the person'
export const WHY = 'Keep the note the person asked for.'
/** What the plan card says it is, which names no agent: the title and the Agent fact do. */
export const PLAN_MESSAGE = 'These are the steps it plans. You are asked again before each step that changes something. The agent\'s reasons below are its own words, not the browser\'s.'

const USAGE = { inputTokens: 100, outputTokens: 10 }

export type Node = Awaited<ReturnType<typeof startFixtureGateway>>

export interface CodesRun {
  readonly run: ModelRun
  readonly node: Node
  /** The content id of the folder the node holds `note.txt` in. */
  readonly docs: string
  readonly close: () => Promise<void>
}

/** The fixture node each rig's launches read from, so a launch on the same profile again (`rig`) reads from the node the first one did and the rig's end is the node's. */
const nodesOf = new WeakMap<Rig, Node>()

/**
 * The shell with a fixture node that adds and keeps content, holding a folder with the note, and the scripted models. The node is what answers the IPFS code in a launch: the browser's IPFS
 * rows start off in a run unless a node stands in, so a launch without one has no integration answering `IPFS_0_2` and an agent is offered no tool of it. A launch on the same profile
 * again takes the `rig` and `reuse` of the first, as `launchModels` does, and reads from the same node.
 */
export async function launchWithNode (options: Pick<LaunchOptions, 'scheme' | 'env' | 'args' | 'reuse' | 'rig'> & { readonly sites?: Record<string, Record<string, string>> } = {}): Promise<CodesRun> {
  const tree = await withDeclaredTree(scriptedModelBundle())
  const { sites, ...launch } = options
  const kept = launch.rig === undefined ? undefined : nodesOf.get(launch.rig)
  const node = kept ?? await startFixtureGateway({ docs: { 'index.html': '<!doctype html><title>docs</title>', 'note.txt': NOTE }, v1: tree, ...sites }, { features: 'add,pin' })
  let run: ModelRun | undefined
  try {
    const rig = launch.rig ?? await startRig({ v1: tree, ...sites }, {})
    if (launch.rig === undefined) {
      nodesOf.set(rig, node)
      const closeRig = rig.close
      rig.close = async () => { await closeRig(); await node.close().catch(() => {}) }
    }
    run = await launchModels({ ...launch, rig, env: { ...launch.env, ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500' } })
  } catch (error) {
    if (kept === undefined) await node.close()
    throw error
  }
  const started = run
  return { run: started, node, docs: node.roots['docs'] ?? '', close: async () => { await started.close().catch(() => {}); await node.close().catch(() => {}) } }
}

/** `launchModels` with the fixture node in place (`launchWithNode`): what a spec that reads the tools an agent is offered launches, as the IPFS integration answers `IPFS_0_2` there. Closing the run closes the node. */
export async function launchModelsWithNode (options: Pick<LaunchOptions, 'rig' | 'reuse' | 'scheme' | 'env' | 'args'> = {}): Promise<ModelRun> {
  const launched = await launchWithNode(options)
  return { ...launched.run, close: launched.close }
}

export const cidOf = async (bytes: Uint8Array): Promise<string> => CID.createV1(raw.code, await sha256.digest(bytes)).toString()

/** The requests the node has had that begin with `prefix`. */
export const requestsTo = (node: Node, prefix: string): number => node.requests.filter((request) => request.startsWith(prefix)).length

/** A step of the model that writes `text` and calls the tool `name` with `args`. */
export const callStep = (id: string, name: string, args: Record<string, unknown>, text = 'Working.'): Script =>
  ({ steps: [{ text }, { toolCall: { id, name, arguments: JSON.stringify(args) } }], stop: 'tool', usage: USAGE })

/** The words of the groups the first question offers for the four codes that only read: they start on. */
export const READS = [
  'Read web pages as text', 'Look up names such as bisq.eth and what they point to',
  'Read files from IPFS', 'Open a preview of a site it keeps on this computer',
  'Read files from Swarm'
]
/** The words of those that write, change a name, keep files or publish: they start off. */
export const CHANGES = [
  'Change where your names point',
  'Keep files on this computer through IPFS', 'Publish files from this computer to the IPFS network', 'Keep a lasting IPFS address for your site',
  'Publish files to Swarm'
]

/** One row of the question the first panel open draws, as the person reads it and as its switch is named. */
export interface QuestionRow { readonly id: string, readonly text: string, readonly on: boolean }

export async function rowsOf (question: Page): Promise<QuestionRow[]> {
  return await question.evaluate(() => Array.from(document.querySelectorAll('.q .q-choice')).map((row) => ({
    id: (row.querySelector('.q-switch') as HTMLElement | null)?.dataset['choice'] ?? '',
    text: (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
    on: row.querySelector('.q-switch')?.getAttribute('aria-checked') === 'true'
  })))
}

/** With AI agents on, opens the agent's panel, switches on every row of the first question, switches off each whose text holds one of `off`, allows the rest, and gives the panel once it is connected. `rows` is how the question started. */
export async function startAgentWithout (run: ModelRun, off: readonly string[]): Promise<{ panel: Page, rows: QuestionRow[] }> {
  await pressAgentSwitch(run.app, run.chrome)
  if (!(await waitFor(() => storedSetting(profileOf(run.app), 'ai.agent') === true, 20_000))) throw new Error('AI agents did not turn on')
  await toggleAgent(run.app)
  const question = await waitQuestion(run.app)
  await question.waitForSelector('.q:not(.arming)')
  const rows = await rowsOf(question)
  await switchEverythingOn(question)
  for (const row of rows) {
    if (row.id === '' || !off.some((words) => row.text.includes(words))) continue
    await question.locator(`.q .q-switch[data-choice="${row.id}"]`).click()
    await question.waitForSelector(`.q .q-switch[data-choice="${row.id}"][aria-checked="false"]`)
  }
  await answerQuestion(run.app, 'Allow')
  const panel = await panelPage(run.app, AGENT_PANEL_URL)
  if (!(await connected(panel))) throw new Error('the panel did not connect')
  return { panel, rows }
}

/** What the plan card of the browser showed. */
export interface PlanCard { readonly title: string, readonly detail: string, readonly buttons: string[], readonly message: string, readonly facts: string[] }

/** Waits for the plan card, past its guard, and says what it showed; the caller presses. */
export async function planCard (app: ElectronApplication): Promise<PlanCard> {
  const page = await waitQuestion(app)
  await page.waitForSelector('.q:not(.arming)')
  const said = await readQuestion(page)
  return { title: said.title, detail: said.detail, buttons: said.buttons, message: said.message, facts: said.facts }
}

/** Waits until the conversation shows more than `before` cards and the last is in `state`, and gives it: the card of the task just sent, never that of the one before. */
export async function newCard (panel: Page, before: number, state: string, timeoutMs = 60_000): Promise<Card | undefined> {
  await waitFor(async () => { const cards = await cardsOf(panel); return cards.length > before && cards.at(-1)?.state === state }, timeoutMs)
  const cards = await cardsOf(panel)
  return cards.length > before ? cards.at(-1) : undefined
}

/** Answers the question for a read of an address the person did not write with Allow once, and waits until the card shows the read done, so the next question a spec waits for is not this one closing. */
export async function allowComposedRead (run: ModelRun, panel: Page, done = 'IPFS_0_2 get: done'): Promise<void> {
  await answerQuestion(run.app, 'Allow once')
  if (!(await waitFor(async () => (await cardsOf(panel)).at(-1)?.steps.some((step) => step.calls.includes(done)) === true, 30_000))) throw new Error(`the read did not finish after its question was answered (${done})`)
}

/** The reason the agent gave, as the confirmation sheet shows it apart from the browser's facts, and the caption over it. */
export async function agentBox (sheet: Page): Promise<{ caption: string, words: string }> {
  return await sheet.evaluate(() => ({
    caption: (document.querySelector('.cs-agent .cs-payload-caption, .cs-agent > :first-child')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    words: (document.querySelector('.cs-agent-words')?.textContent ?? '').replace(/\s+/g, ' ').trim()
  }))
}

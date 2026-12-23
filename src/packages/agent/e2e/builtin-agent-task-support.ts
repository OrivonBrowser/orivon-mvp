// What the specs of the built-in agent's tasks share: the scripts the scripted model is queued with, the task cards the panel draws read back
// through the page, and the start that gets the agent's uses on and its panel open.
import type { Page } from 'playwright'
import { AGENT_PANEL_URL, AGENT_PRINCIPAL, AGENT_ROW, connected, pressAgentSwitch } from './builtin-agent-support.js'
import { panelPage, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { storedSetting } from '../../../../test/integrations/ai-agent-support.js'
import { principalOf, seam } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { entryPath, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

/** A script in the format of the scripted model (test/apps/integrations/scripted-model/README.md). */
export interface Script {
  readonly steps: ReadonlyArray<Record<string, unknown>>
  readonly stop: 'end' | 'tool'
  readonly usage: { readonly inputTokens: number, readonly outputTokens: number }
}

const USAGE = { inputTokens: 100, outputTokens: 10 }

/** The tools of the workspace's files, in the order the agent offers them. */
export const FILE_TOOLS = 'list_files,read_file,write_file,edit_file,search_files'

/** The two tools that start a site from a template and build it. */
export const SITE_TOOLS = 'new_site,build'

/** The tools the agent offers the model with each request, in the order it offers them: the five of its workspace's files, then the two that make a site. */
export const WORKSPACE_TOOLS = `${FILE_TOOLS},${SITE_TOOLS}`

/** The tools of its four codes with every group allowed, in the order of the codes and of the functions of each (the tool that keeps a folder, and the one that publishes one, follow the functions of their code), and the plan tool, offered after the workspace's. */
export const CODE_TOOLS = [
  'WEB_FETCH_0_1__fetchText',
  'NAMES_0_2__resolve', 'NAMES_0_2__setRecord',
  'IPFS_0_2__get', 'IPFS_0_2__stat', 'IPFS_0_2__add', 'IPFS_0_2__pin', 'IPFS_0_2__unpin', 'IPFS_0_2__pins', 'IPFS_0_2__importBegin', 'IPFS_0_2__importChunk', 'IPFS_0_2__importEnd',
  'IPFS_0_2__previewOpen', 'IPFS_0_2__provide', 'IPFS_0_2__unprovide', 'IPFS_0_2__published', 'IPFS_0_2__keyCreate', 'IPFS_0_2__namePublish', 'keep_site',
  'SWARM_0_4__get', 'SWARM_0_4__feedGet', 'SWARM_0_4__feedCreate', 'SWARM_0_4__feedUpdate', 'SWARM_0_4__batches', 'SWARM_0_4__pin', 'SWARM_0_4__unpin', 'SWARM_0_4__pins', 'publish_folder',
  'plan'
].join()

/** The tools the agent offers the model with each request when the person allowed everything its first question offers. */
export const ALL_TOOLS = `${WORKSPACE_TOOLS},${CODE_TOOLS}`

/** The tools the agent offers the model with each request when the person pressed Allow on the first question as it starts: only the groups that read are on, and the plan tool follows the tools of any code. */
export const READ_TOOLS = [
  WORKSPACE_TOOLS, 'WEB_FETCH_0_1__fetchText', 'NAMES_0_2__resolve', 'IPFS_0_2__get', 'IPFS_0_2__stat', 'IPFS_0_2__previewOpen', 'SWARM_0_4__get', 'SWARM_0_4__feedGet', 'plan'
].join()

/** A step that writes `text` and then asks for a tool the agent was not given, after `wait` milliseconds. */
export const toolStep = (id: string, text = 'Working.', wait = 0): Script =>
  ({ steps: [{ text }, ...(wait > 0 ? [{ wait }] : []), { toolCall: { id, name: 'get_time', arguments: '{}' } }], stop: 'tool', usage: USAGE })

/** A step that thinks, writes `text` and then asks for a tool the agent was not given, after `wait` milliseconds. The reasoning comes as the items `reasoning` gives, in the order given. */
export const thoughtStep = (id: string, reasoning: readonly string[], text = 'Working.', wait = 0): Script =>
  ({ steps: [...reasoning.map((piece) => ({ reasoning: piece })), { text }, ...(wait > 0 ? [{ wait }] : []), { toolCall: { id, name: 'get_time', arguments: '{}' } }], stop: 'tool', usage: USAGE })

/** The last step of a task: the words it ends with. */
export const finalStep = (text: string): Script => ({ steps: [{ text }], stop: 'end', usage: USAGE })

/** The last step of a task that thinks first: its reasoning as the items `reasoning` gives, then the words it ends with. */
export const thoughtFinal = (reasoning: readonly string[], text: string): Script =>
  ({ steps: [...reasoning.map((piece) => ({ reasoning: piece })), { text }], stop: 'end', usage: USAGE })

/** A step that writes `Starting` and goes on until the browser withdraws the call. */
export const hangStep: Script = { steps: [{ text: 'Starting' }, { wait: 600_000 }], stop: 'end', usage: USAGE }

/** The scripts the next calls of the first scripted model answer from, replacing any not yet used. */
export async function queueScripts (run: ModelRun, scripts: readonly Script[]): Promise<void> {
  await seam(run.app, 'call', principalOf('a'), 'queueScripts', scripts)
}

export interface Card {
  readonly state: string
  readonly heading: string
  /** The words under the heading that say why a failed task could not go on, or ''. */
  readonly failure: string
  readonly tokens: string
  readonly wait: string
  /** The line that says how many of the first steps keep no words, or ''. */
  readonly kept: string
  readonly steps: ReadonlyArray<{
    readonly kind: string
    readonly label: string
    readonly text: string
    /** The reasoning under the step, or '' when the step shows none. */
    readonly thinking: string
    /** The words on the disclosure of the reasoning, or '' when the step shows none. */
    readonly thinkingLabel: string
    /** Whether that disclosure is open, or null when the step shows none. */
    readonly thinkingOpen: boolean | null
    /** The word of the line that says the model thought and did not share its words, or '' when the step has none. */
    readonly thought: string
    /** The note on that line, or ''. */
    readonly thoughtNote: string
    /** Whether the line holds anything the person could open: a disclosure, a summary or a button. */
    readonly thoughtOpens: boolean
    readonly calls: readonly string[]
  }>
}

/**
 * Starts the agent's own page asking the browser for the list of its AI models every 20 ms. A page's calls to one code share a bucket of 64 that gains 8 a
 * second (src/main/standards/rate-buckets.ts), so the bucket sits empty while this runs and the agent's next call to its model is the browser holding it back.
 * A task empties the bucket by itself only when its steps come faster than about twenty a second, which a machine under load never does: this takes
 * the machine's speed out of a spec whose subject is what the card says of a held-back call. The list of models is a cheap call the agent is already
 * allowed to make, so nothing else of the agent's is changed. `letModelCallsThrough` ends it.
 */
export async function holdModelCallsBack (run: ModelRun): Promise<void> {
  const started = await seam<string>(run.app, 'call', AGENT_PRINCIPAL, 'eval', `(async () => {
    const model = await window.orivonIntegration.use('LLM_0_1')
    if (model === null || typeof model.models !== 'function') return 'no handle'
    window.__holdingBack = true
    const ask = () => { if (window.__holdingBack !== true) return; model.models().catch(() => {}); setTimeout(ask, 20) }
    ask()
    return 'holding'
  })()`)
  if (started !== 'holding') throw new Error(`the agent's page could not start asking for its models: ${started}`)
}

/** Ends what `holdModelCallsBack` started; the bucket refills from there at 8 calls a second. */
export async function letModelCallsThrough (run: ModelRun): Promise<void> {
  await seam<string>(run.app, 'call', AGENT_PRINCIPAL, 'eval', "(() => { window.__holdingBack = false; return 'released' })()")
}

/** The task cards of the conversation on show, in order. */
export const cardsOf = async (panel: Page): Promise<Card[]> =>
  await panel.locator('#messages .task').evaluateAll((items) => items.map((item) => ({
    state: (item as HTMLElement).dataset.state ?? '',
    heading: item.querySelector('.task-heading')?.textContent ?? '',
    failure: item.querySelector('.task-failure')?.textContent ?? '',
    tokens: item.querySelector('.task-tokens')?.textContent ?? '',
    wait: item.querySelector('.task-wait')?.textContent ?? '',
    kept: item.querySelector('.task-kept')?.textContent ?? '',
    steps: [...item.querySelectorAll(':scope > .task-steps > .step')].map((step) => ({
      kind: (step as HTMLElement).dataset.kind ?? '',
      label: step.querySelector('.step-label')?.textContent ?? '',
      text: step.querySelector(':scope > .step-text')?.textContent ?? '',
      thinking: step.querySelector(':scope > .step-thinking > .step-thinking-text')?.textContent ?? '',
      thinkingLabel: step.querySelector(':scope > .step-thinking > summary')?.textContent ?? '',
      thinkingOpen: (step.querySelector(':scope > .step-thinking') as HTMLDetailsElement | null)?.open ?? null,
      thought: step.querySelector(':scope > .step-thought > .step-thought-label')?.textContent ?? '',
      thoughtNote: step.querySelector(':scope > .step-thought > .step-thought-note')?.textContent ?? '',
      thoughtOpens: step.querySelector(':scope > .step-thought details, :scope > .step-thought summary, :scope > .step-thought button, :scope > details.step-thought') !== null,
      calls: [...step.querySelectorAll('.call')].map((call) => `${call.querySelector('.call-name')?.textContent ?? ''} ${call.querySelector('.call-summary')?.textContent ?? ''}`.trim())
    }))
  })))

export const lastCard = async (panel: Page): Promise<Card | undefined> => (await cardsOf(panel)).at(-1)

/** Waits until the last card is in `state`, and gives it. */
export async function cardIn (panel: Page, state: string, timeoutMs = 30_000): Promise<Card | undefined> {
  await waitFor(async () => (await lastCard(panel))?.state === state, timeoutMs)
  return await lastCard(panel)
}

/** The agent is added with the groups that read switched on. This switches, on its entry in Integrations, every group on but those whose words hold one of `off`, which end off. */
export async function setAgentUses (run: ModelRun, off: readonly string[] = []): Promise<Array<{ text: string, on: boolean }>> {
  const started: Array<{ text: string, on: boolean }> = []
  const page = await openIntegrations(run.app, run.chrome, entryPath(AGENT_ROW))
  const rows = page.locator('#section-uses li').filter({ has: page.locator('.switch') })
  await rows.first().waitFor()
  const count = await rows.count()
  for (let at = 0; at < count; at += 1) {
    const row = rows.nth(at)
    const words = `${(await row.getAttribute('title')) ?? ''} ${(await row.textContent()) ?? ''}`
    const wanted = !off.some((each) => words.includes(each))
    const toggle = row.locator('.switch')
    const on = (await toggle.getAttribute('aria-checked')) === 'true'
    started.push({ text: words.replace(/\s+/g, ' ').trim(), on })
    if (on === wanted) continue
    await toggle.click()
    if (!(await waitFor(async () => (await rows.nth(at).locator('.switch').getAttribute('aria-checked')) === String(wanted), 20_000))) throw new Error(`a use of the agent did not switch ${wanted ? 'on' : 'off'}: ${words}`)
  }
  return started
}

/** With AI agents on, switches every group the agent uses on, opens its panel, and gives the panel once it is connected. */
export async function startAgent (run: ModelRun): Promise<Page> {
  await pressAgentSwitch(run.app, run.chrome)
  if (!(await waitFor(() => storedSetting(profileOf(run.app), 'ai.agent') === true, 20_000))) throw new Error('AI agents did not turn on')
  await setAgentUses(run)
  await toggleAgent(run.app)
  const panel = await panelPage(run.app, AGENT_PANEL_URL)
  if (!(await connected(panel))) throw new Error('the panel did not connect')
  return panel
}

/** The agent's daily limit row on its entry in Integrations: it stands under the row of the group it limits, in 'Uses from your browser'. */
export const LIMIT_ROW = '#section-uses li.budget'

/** The agent's entry in Integrations, loaded afresh so that it draws the day's use as it stands. */
export async function openLimitPage (run: ModelRun): Promise<Page> {
  const page = await openIntegrations(run.app, run.chrome, entryPath(AGENT_ROW))
  await page.reload()
  await page.waitForLoadState('load')
  await page.locator(LIMIT_ROW).waitFor()
  return page
}

/** Sets the day's limit of tokens on the entry, or takes it off with an empty box. The page draws the row again when what it shows changes, which drops a number typed in the one it replaces, so a number that does not enable Set is typed again. */
export async function setDailyLimit (page: Page, text: string): Promise<void> {
  const row = page.locator(LIMIT_ROW)
  const set = row.getByRole('button', { name: /^Set the daily limit/ })
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await row.locator('.budget-input').fill(text)
    if (!(await waitFor(async () => await set.isEnabled(), 2_500))) continue
    try {
      await set.click({ timeout: 5_000 })
      return
    } catch {
      // The row was drawn again under the pointer: type the number into the new one.
    }
  }
  throw new Error(`the daily limit ${JSON.stringify(text)} could not be set: Set stayed off`)
}

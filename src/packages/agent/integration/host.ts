// The built-in agent's hidden page, as the browser serves it from the files it ships: it opens the conversations of its own session,
// answers its panel over a BroadcastChannel, and asks the person's AI model through `orivon.use` like any agent a site offers.
import type { AgentMode, AgentPlanStep, CodeHandle } from '../../../contracts/index.js'
import { MODEL_CODE } from './answer.js'
import { createBuildClient } from './build/client.js'
import { buildCountsOf } from './build/counts.js'
import type { BuildCounts } from './build/counts.js'
import { spawnBuildWorker } from './build/spawn.js'
import { createCodeAccess } from './codes/access.js'
import { idbCountStorage, openCodeCounter } from './codes/counts.js'
import { TOOL_CODES } from './codes/uses.js'
import type { CodeCounts } from './codes/counts.js'
import { createAgentHost } from './host-core.js'
import type { ModelHandle } from './host-core.js'
import { CHANNEL, parsePanelMessage } from './protocol.js'
import { LAST_TASK_PARTS, lastTaskCookie, lastTaskValues } from './last-task.js'
import { openConversationStore } from './store.js'
import type { ConversationStore } from './store.js'
import type { Usage } from './store.js'
import { USAGE_COOKIE, usageValue } from './usage-cookie.js'
import { openWorkspaceStore } from './workspace/store.js'
import type { WorkspaceCounts } from './workspace/store.js'

interface IntegrationSurface {
  use: (code: string | string[]) => Promise<unknown>
  /** Present only in the host of an AI agent. */
  agent?: { plan: (steps: readonly AgentPlanStep[]) => Promise<void>, mode?: () => Promise<AgentMode> }
}

const surface = (window as unknown as { orivonIntegration?: IntegrationSurface }).orivonIntegration
const channel = new BroadcastChannel(CHANNEL)

let kept: Usage | null = null
let workspaceCounts: WorkspaceCounts | undefined
let codeCounts: CodeCounts | undefined
let buildCounts: BuildCounts | undefined

/** Tells the browser how much is kept, in a cookie of this session: counts only, which a bug report states. */
function report (): void {
  if (kept === null) return
  const usage = workspaceCounts === undefined ? kept : { ...kept, workspace: workspaceCounts, ...buildCounts === undefined ? {} : { builds: buildCounts }, ...(codeCounts === undefined ? {} : { codes: codeCounts }) }
  document.cookie = `${USAGE_COOKIE}=${usageValue(usage)}; path=/; max-age=31536000; secure; samesite=strict`
}

/** Leaves the task that started last in cookies of this session, for the person who chooses to include it in a bug report; the browser reads them only then. */
async function reportTask (store: ConversationStore): Promise<void> {
  const values = lastTaskValues(await store.latestTask())
  for (let part = 0; part < LAST_TASK_PARTS; part++) {
    const value = values[part]
    document.cookie = `${lastTaskCookie(part)}=${value ?? ''}; path=/; max-age=${value === undefined ? '0' : '31536000'}; secure; samesite=strict`
  }
}

async function start (): Promise<void> {
  const store = await openConversationStore()
  const workspace = await openWorkspaceStore()
  // A task a restart or a crash cut off is shown as stopped, with its steps, and never taken up again.
  await store.settleTasks()
  kept = await store.usage()
  workspaceCounts = await workspace.usage()
  buildCounts = buildCountsOf(await workspace.tallies())
  report()
  let taskReport: Promise<void> = Promise.resolve()
  const reportLastTask = (): void => {
    taskReport = taskReport.then(async () => { await reportTask(store) }).catch((error: unknown) => { console.error('[orivon-agent]', error) })
  }
  reportLastTask()
  const reportWorkspace = (): void => {
    Promise.all([workspace.usage(), workspace.tallies()])
      .then(([counts, tallies]) => { workspaceCounts = counts; buildCounts = buildCountsOf(tallies); report() })
      .catch((error: unknown) => { console.error('[orivon-agent]', error) })
  }
  const counter = await openCodeCounter(idbCountStorage())
  codeCounts = counter.usage()
  counter.onChange(() => { codeCounts = counter.usage(); report() })
  report()
  const agent = surface?.agent
  // The mode is read through the member each time it is needed, never kept: the person can change it between two requests.
  const mode = agent?.mode === undefined ? undefined : async (): Promise<AgentMode> => await agent.mode?.() as AgentMode
  const codes = createCodeAccess(surface === undefined ? undefined : {
    use: async (list) => await surface.use(list) as ReadonlyArray<CodeHandle | null>,
    ...(agent === undefined ? {} : { plan: async (steps: readonly AgentPlanStep[]) => { await agent.plan(steps) } }),
    ...(mode === undefined ? {} : { mode })
  }, counter, TOOL_CODES, workspace)
  const host = createAgentHost({
    store,
    workspace,
    ...(mode === undefined ? {} : { mode }),
    build: createBuildClient(spawnBuildWorker),
    codes,
    model: async () => surface === undefined ? null : await surface.use(MODEL_CODE) as ModelHandle | null,
    post: (message) => {
      if (message.type === 'list') { kept = message.usage; report() }
      if (message.type === 'list' || message.type === 'workspace') reportWorkspace()
      if (message.type === 'list' || message.type === 'conversation') reportLastTask()
      channel.postMessage(message)
    },
    now: () => Date.now(),
    newId: () => crypto.randomUUID()
  })
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const message = parsePanelMessage(event.data)
    if (message !== null) host.handle(message).catch((error: unknown) => { console.error('[orivon-agent]', error) })
  }
  // The panel may have been waiting before this page was up.
  channel.postMessage({ type: 'up' })
}

start().catch((error: unknown) => { console.error('[orivon-agent] could not start', error) })

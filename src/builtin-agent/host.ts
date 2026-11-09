// The built-in agent's hidden page, as the browser serves it from the files it ships: it opens the conversations of its own session,
// answers its panel over a BroadcastChannel, and asks the person's AI model through `orivon.use` like any agent a site offers.
import { MODEL_CODE } from './answer.js'
import { createBuildClient } from './build/client.js'
import { buildCountsOf } from './build/counts.js'
import type { BuildCounts } from './build/counts.js'
import { spawnBuildWorker } from './build/spawn.js'
import { createAgentHost } from './host-core.js'
import type { ModelHandle } from './host-core.js'
import { CHANNEL, parsePanelMessage } from './protocol.js'
import { openConversationStore } from './store.js'
import type { Usage } from './store.js'
import { USAGE_COOKIE, usageValue } from './usage-cookie.js'
import { openWorkspaceStore } from './workspace/store.js'
import type { WorkspaceCounts } from './workspace/store.js'

interface IntegrationSurface {
  use: (code: string) => Promise<unknown>
}

const surface = (window as unknown as { orivonIntegration?: IntegrationSurface }).orivonIntegration
const channel = new BroadcastChannel(CHANNEL)

let kept: Usage | null = null
let workspaceCounts: WorkspaceCounts | undefined
let buildCounts: BuildCounts | undefined

/** Tells the browser how much is kept, in a cookie of this session: counts only, which a bug report states. */
function report (): void {
  if (kept === null) return
  const usage = workspaceCounts === undefined ? kept : { ...kept, workspace: workspaceCounts, ...buildCounts === undefined ? {} : { builds: buildCounts } }
  document.cookie = `${USAGE_COOKIE}=${usageValue(usage)}; path=/; max-age=31536000; secure; samesite=strict`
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
  const reportWorkspace = (): void => {
    Promise.all([workspace.usage(), workspace.tallies()])
      .then(([counts, tallies]) => { workspaceCounts = counts; buildCounts = buildCountsOf(tallies); report() })
      .catch((error: unknown) => { console.error('[orivon-agent]', error) })
  }
  const host = createAgentHost({
    store,
    workspace,
    build: createBuildClient(spawnBuildWorker),
    model: async () => surface === undefined ? null : await surface.use(MODEL_CODE) as ModelHandle | null,
    post: (message) => {
      if (message.type === 'list') { kept = message.usage; report() }
      if (message.type === 'list' || message.type === 'workspace') reportWorkspace()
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

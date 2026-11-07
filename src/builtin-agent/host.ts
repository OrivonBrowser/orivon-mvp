// The built-in agent's hidden page, as the browser serves it from the files it ships: it opens the conversations of its own session,
// answers its panel over a BroadcastChannel, and asks the person's AI model through `orivon.use` like any agent a site offers.
import { MODEL_CODE } from './answer.js'
import { createAgentHost } from './host-core.js'
import type { ModelHandle } from './host-core.js'
import { CHANNEL, parsePanelMessage } from './protocol.js'
import { openConversationStore } from './store.js'
import type { Usage } from './store.js'
import { USAGE_COOKIE, usageValue } from './usage-cookie.js'

interface IntegrationSurface {
  use: (code: string) => Promise<unknown>
}

const surface = (window as unknown as { orivonIntegration?: IntegrationSurface }).orivonIntegration
const channel = new BroadcastChannel(CHANNEL)

/** Tells the browser how much is kept, in a cookie of this session: counts only, which a bug report states. */
function reportUsage (usage: Usage): void {
  document.cookie = `${USAGE_COOKIE}=${usageValue(usage)}; path=/; max-age=31536000; secure; samesite=strict`
}

async function start (): Promise<void> {
  const store = await openConversationStore()
  // A task a restart or a crash cut off is shown as stopped, with its steps, and never taken up again.
  await store.settleTasks()
  reportUsage(await store.usage())
  const host = createAgentHost({
    store,
    model: async () => surface === undefined ? null : await surface.use(MODEL_CODE) as ModelHandle | null,
    post: (message) => {
      if (message.type === 'list') reportUsage(message.usage)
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

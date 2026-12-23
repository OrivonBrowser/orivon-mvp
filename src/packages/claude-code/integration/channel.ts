// The channel between the package's page and its hidden page, which share an origin: the page asks, the hidden page answers with the state as it is. An ask is data
// from a document, so every field is checked here.
import { isEffortLevel } from '../../../standards/llm/model-types.js'
import { CHECK_WORDS } from './login.js'
import type { ClaudeProvider } from './provider.js'
import type { Settings } from './settings.js'

export const CHANNEL = 'orivon-claude-code'
/** The id of a state the hidden page sends unasked. */
export const PUSHED = 'pushed'

export interface PageState {
  readonly check: { readonly ok: boolean, readonly words: string, readonly version: string, readonly plan: string } | null
  readonly models: ReadonlyArray<{ readonly id: string, readonly name: string, readonly effortLevels: readonly string[] }>
  readonly source: string
  readonly defaultId: string
  readonly model: string | null
  readonly effort: string | null
  readonly paid: boolean
  readonly spentUntil: number | null
}

export interface PageMessage { readonly id: string, readonly state: PageState }

export function stateOf (provider: ClaudeProvider, settings: Settings): PageState {
  const check = provider.lastCheck()
  const list = provider.held()
  return {
    check: check === undefined ? null : { ok: check.ok, words: check.ok ? '' : CHECK_WORDS[check.code], version: check.version, plan: check.ok ? check.plan : '' },
    models: list.models.map((model) => ({ id: model.entry.id, name: model.entry.name, effortLevels: model.effortLevels })),
    source: list.source,
    defaultId: list.defaultId,
    model: settings.model() ?? null,
    effort: settings.effort() ?? null,
    paid: settings.paid(),
    spentUntil: provider.spentUntil() ?? null
  }
}

/** Does what one message asks; true when it was one of the page's asks. */
export async function act (provider: ClaudeProvider, settings: Settings, ask: Record<string, unknown>): Promise<boolean> {
  switch (ask['type']) {
    case 'state':
      if (provider.lastCheck() === undefined) await provider.models()
      return true
    case 'check':
      await provider.refresh()
      return true
    case 'paid':
      if (typeof ask['on'] !== 'boolean') return false
      settings.setPaid(ask['on'])
      return true
    case 'choose': {
      const list = await provider.models()
      const { model, effort } = ask
      if (model !== undefined && model !== null && !list.models.some((each) => each.entry.id === model)) return false
      const runs = list.models.find((each) => each.entry.id === ((model === undefined ? settings.model() : model) ?? list.defaultId))
      if (effort !== undefined && effort !== null && !(isEffortLevel(effort) && runs?.effortLevels.includes(effort) === true)) return false
      if (model === undefined && effort === undefined) return false
      if (model !== undefined) settings.setModel(model as string | null)
      if (effort !== undefined) settings.setEffort(effort as string | null)
      return true
    }
    default: return false
  }
}

export interface HostChannel {
  postMessage: (message: PageMessage) => void
  addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void
}

/** Answers the page's asks and returns the push of the state as it is now. */
export function serveChannel (provider: ClaudeProvider, settings: Settings, channel: HostChannel = new BroadcastChannel(CHANNEL)): () => void {
  channel.addEventListener('message', (event) => {
    const ask = (typeof event.data === 'object' && event.data !== null ? event.data : {}) as Record<string, unknown>
    const { id } = ask
    if (typeof id !== 'string' || id === PUSHED || id.length > 64 || typeof ask['type'] !== 'string') return
    void act(provider, settings, ask).then((done) => { if (done) channel.postMessage({ id, state: stateOf(provider, settings) }) }, () => undefined)
  })
  return () => { channel.postMessage({ id: PUSHED, state: stateOf(provider, settings) }) }
}

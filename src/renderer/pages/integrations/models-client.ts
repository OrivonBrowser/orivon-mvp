// The Models page's line to main: the `models` domain of the internal channel, and the topic main announces a change on. What each request may do is
// decided in main, per call.
import type { ClaudeCheckReply, ModelsReply } from '../../../main/standards/models-domain.js'
import type { ModelsList } from '../../../main/standards/models-view.js'
import type { PLAN_WORDS } from '../../../main/standards/model-providers/plan-words.js'
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'

export type { ClaudeCheckReply, ModelsReply, ModelsList }
export type PlanWords = typeof PLAN_WORDS

export class ModelsClient {
  constructor (private readonly bridge: OrivonInternal = internalBridge()) {}

  /** The connections as they are now; undefined when main did not answer with a list. */
  async list (): Promise<ModelsList | undefined> {
    const reply = await this.bridge.request('models', { type: 'list' }) as ModelsList | undefined
    return reply !== undefined && Array.isArray(reply.rows) && Array.isArray(reply.kinds) ? reply : undefined
  }

  /** A change main is asked to make. A reply that is not one reads as nothing having answered. */
  async send (type: string, body: object = {}): Promise<ModelsReply | undefined> {
    const reply = await this.bridge.request('models', { ...body, type }) as ModelsReply | undefined
    return typeof reply === 'object' && reply !== null && typeof reply.ok === 'boolean' ? reply : undefined
  }

  /** What looking for the person's Claude Code found; undefined when main did not answer with a finding. */
  async claudeCheck (): Promise<ClaudeCheckReply['check'] | undefined> {
    const reply = await this.bridge.request('models', { type: 'claudeCheck' }) as ClaudeCheckReply | undefined
    return reply?.ok === true && typeof reply.check?.code === 'string' ? reply.check : undefined
  }

  async planWords (): Promise<PlanWords | undefined> {
    const reply = await this.bridge.request('models', { type: 'planWords' }) as PlanWords | undefined
    return typeof reply?.button === 'string' ? reply : undefined
  }

  /** Calls `listener` whenever main says a connection, a call, the order or the setting changed. Returns the removal. */
  onChange (listener: () => void): () => void {
    return this.bridge.onEvent((topic) => { if (topic === 'models.changed') listener() })
  }
}

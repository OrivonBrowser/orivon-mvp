// The Models page's line to main: the `models` domain of the internal channel, and the topic main announces a change on. What each request may do is
// decided in main, per call.
import type { ClaudeCheckReply, ModelsReply } from '../../../main/standards/models-domain.js'
import type { ModelsList } from '../../../main/standards/models-view.js'
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'

export type { ClaudeCheckReply, ModelsReply, ModelsList }

export class ModelsClient {
  constructor (private readonly bridge: OrivonInternal = internalBridge()) {}

  /** The connection as it is now; undefined when main did not answer with a list. */
  async list (): Promise<ModelsList | undefined> {
    const reply = await this.bridge.request('models', { type: 'list' }) as ModelsList | undefined
    return reply !== undefined && Array.isArray(reply.rows) ? reply : undefined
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

  /** Calls `listener` whenever main says the connection, a call or the order changed. Returns the removal. */
  onChange (listener: () => void): () => void {
    return this.bridge.onEvent((topic) => { if (topic === 'models.changed') listener() })
  }
}

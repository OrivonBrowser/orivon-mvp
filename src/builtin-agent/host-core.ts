// What the built-in agent's hidden page does with a message from its panel: keep the conversation, make the one request to the person's
// AI model, relay the answer as it is written, and end it when the person presses Stop. No loop and no tools: one request, one answer.
// Everything outside the page is handed in, so the tests drive it with a store and a model of their own.
import { describeFailure, readAnswer, requestOf } from './answer.js'
import type { ModelRequest, ModelStream } from './answer.js'
import { MAX_CONVERSATIONS, MAX_STORED_BYTES, hasRoom, titleOf } from './bounds.js'
import type { StoredConversation } from './bounds.js'
import type { HostMessage, PanelMessage } from './protocol.js'
import type { ConversationStore } from './store.js'

/** What `orivon.use('LLM_0_1')` gives the page when the person has allowed it. */
export interface ModelHandle {
  respond: (request: ModelRequest) => ModelStream
}

export interface HostDeps {
  readonly store: ConversationStore
  /** The handle for the model code, or null when the person has not allowed it. */
  readonly model: () => Promise<ModelHandle | null>
  readonly post: (message: HostMessage) => void
  readonly now: () => number
  readonly newId: () => string
}

export interface AgentHost {
  handle: (message: PanelMessage) => Promise<void>
}

interface Running {
  readonly id: string
  text: string
  stopped: boolean
  removed: boolean
  stream: ModelStream | undefined
}

const MIB = 1024 * 1024

export const droppedNotice = (dropped: number): string =>
  `${String(dropped)} of the oldest conversations ${dropped === 1 ? 'was' : 'were'} deleted: the agent keeps at most ${String(MAX_CONVERSATIONS)} conversations or ${String(MAX_STORED_BYTES / MIB)} MiB.`

export function createAgentHost (deps: HostDeps): AgentHost {
  const { store, post } = deps
  let running: Running | undefined

  const postList = async (): Promise<void> => { post({ type: 'list', conversations: await store.list(), usage: await store.usage() }) }
  const keep = async (conversation: StoredConversation): Promise<void> => {
    const { dropped } = await store.save(conversation)
    if (dropped > 0) post({ type: 'notice', text: droppedNotice(dropped) })
  }
  const failed = (id: string | null, code: 'no-model' | 'busy' | 'full' | 'provider' | 'unavailable', message: string): void => { post({ type: 'failed', id, code, message }) }

  /** Takes the one place there is for an answer, at once and before anything is awaited, so two sends cannot both start. */
  async function send (given: string | null, text: string): Promise<void> {
    if (running !== undefined) { failed(running.id, 'busy', 'The agent is still answering.'); return }
    const turn: Running = { id: given ?? deps.newId(), text: '', stopped: false, removed: false, stream: undefined }
    running = turn
    try {
      const now = deps.now()
      const held = given === null ? undefined : await store.get(given)
      if (given !== null && held === undefined) { failed(given, 'unavailable', 'That conversation is gone.'); return }
      if (held !== undefined && !hasRoom(held)) { failed(given, 'full', 'This conversation is full. Start a new one.'); return }
      const base = held ?? { id: turn.id, title: titleOf(text), createdAt: now, updatedAt: now, messages: [] }
      const conversation: StoredConversation = { ...base, updatedAt: now, messages: [...base.messages, { role: 'user', text }] }
      await keep(conversation)
      post({ type: 'conversation', conversation, streaming: '' })
      await postList()
      await answer(conversation, turn)
    } finally {
      running = undefined
    }
  }

  async function answer (conversation: StoredConversation, turn: Running): Promise<void> {
    const model = await deps.model().catch(() => null)
    if (model === null) { failed(conversation.id, 'no-model', describeFailure('denied')); return }
    const stream = model.respond(requestOf(conversation.messages, conversation.id))
    turn.stream = stream
    if (turn.stopped) stream.cancel()
    const answered = await readAnswer(stream, (piece) => {
      turn.text += piece
      post({ type: 'delta', id: conversation.id, text: piece })
    }, () => turn.stopped)
    if (turn.removed) { await postList(); return }
    const messages = answered.text === '' ? conversation.messages : [...conversation.messages, { role: 'assistant' as const, text: answered.text, ...(answered.cut ? { cut: true as const } : {}) }]
    const saved = { ...conversation, updatedAt: deps.now(), messages }
    await keep(saved)
    post({ type: 'conversation', conversation: saved, streaming: '' })
    if (answered.error !== undefined) failed(conversation.id, 'provider', describeFailure(answered.error))
    post({ type: 'done', id: conversation.id, stopReason: answered.stopReason })
    await postList()
  }

  function stop (): void {
    if (running === undefined) return
    running.stopped = true
    running.stream?.cancel()
  }

  return {
    handle: async (message) => {
      switch (message.type) {
        case 'hello':
          post({ type: 'ready', busy: running?.id ?? null })
          await postList()
          return
        case 'open': {
          const conversation = await store.get(message.id)
          if (conversation === undefined) failed(message.id, 'unavailable', 'That conversation is gone.')
          else post({ type: 'conversation', conversation, streaming: running?.id === message.id ? running.text : '' })
          return
        }
        case 'send':
          await send(message.id, message.text)
          return
        case 'stop':
          stop()
          return
        case 'remove':
          if (running?.id === message.id) { running.removed = true; stop() }
          await store.remove(message.id)
          await postList()
      }
    }
  }
}

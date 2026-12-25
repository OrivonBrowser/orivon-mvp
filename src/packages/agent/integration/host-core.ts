// What the built-in agent's hidden page does with a message from its panel: keep the conversation, run the person's message as a task over their
// AI model, relay the words as they are written and the steps as they are taken, and obey Stop, Pause and the person's added words. Everything
// outside the page is handed in, so the tests drive it with a store and a model of their own.
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { AgentMode } from '../../../contracts/index.js'
import { NO_MODEL_WORDS, NO_TOOLS_WORDS, describeFailure, hasNoModel, hasNoToolModel, instructionsFor, readsPictures } from './answer.js'
import type { ModelHandle } from './answer.js'
import { MAX_CONVERSATIONS, MAX_OUTPUT_TOKENS, MAX_STORED_BYTES, hasRoom, makeRoom, titleOf, withTask } from './bounds.js'
import type { StoredConversation, StoredTask } from './bounds.js'
import type { CodeAccess } from './codes/access.js'
import { PLAN_TOOL } from './codes/plan-tool.js'
import { FALLBACK_MODE, isAgentMode } from './modes.js'
import type { ModeSource } from './modes.js'
import { respondStreamFn } from './model-stream.js'
import type { HostMessage, PanelMessage } from './protocol.js'
import type { ConversationStore } from './store.js'
import { startTask } from './task.js'
import type { RunningTask } from './task.js'
import type { BuildClient } from './build/client.js'
import { createBuildTools } from './build/tools.js'
import { createWorkspaceTools } from './workspace/tools.js'
import type { CheckpointInfo, WorkspaceStore } from './workspace/store.js'

export type { ModelHandle }

export interface HostDeps {
  readonly store: ConversationStore
  /** The handle for the model code, or null when the person has not allowed it. */
  readonly model: () => Promise<ModelHandle | null>
  readonly post: (message: HostMessage) => void
  readonly now: () => number
  readonly newId: () => string
  /** The tools a task is handed besides the workspace's and the codes'. */
  readonly tools?: () => readonly AgentTool<any>[]
  /** The codes the person allowed the agent, as tools; without it the agent reaches nothing outside its workspace. */
  readonly codes?: CodeAccess
  /** The agent's workspace: its files, and the checkpoints the person can restore. Without it the agent has no files. */
  readonly workspace?: WorkspaceStore
  /** The mode the person has put the agent in (`orivonIntegration.agent.mode`), read at the start of each request. Without it, or when it fails, the agent is told Manual. */
  readonly mode?: () => Promise<AgentMode>
  /** Bundles the site in a folder of the workspace. Without it, or without a workspace, the agent has no tools that make a site. */
  readonly build?: BuildClient
}

export interface AgentHost {
  handle: (message: PanelMessage) => Promise<void>
}

/** The one task under way, and the conversation it works in as it stands. */
interface Running {
  readonly id: string
  conversation: StoredConversation | undefined
  task: RunningTask | undefined
  /** Stop was asked before the task existed. */
  stopWanted: boolean
  removed: boolean
  /** Writes of the conversation, one after another. */
  saving: Promise<void>
}

const MIB = 1024 * 1024

/** Marks a conversation as the answer to the panel that asked for it. */
const answerTo = (panel: string | undefined): { readonly for?: string } => panel === undefined ? {} : { for: panel }

export const droppedNotice = (dropped: number): string =>
  `${String(dropped)} of the oldest conversations ${dropped === 1 ? 'was' : 'were'} deleted: the agent keeps at most ${String(MAX_CONVERSATIONS)} conversations or ${String(MAX_STORED_BYTES / MIB)} MiB.`

export const tasksDroppedNotice = (dropped: number): string =>
  `${String(dropped)} of the oldest ${dropped === 1 ? 'task record was' : 'task records were'} removed to make room: the messages of the conversation stay.`

const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** Which checkpoint a restore went back to, in words: before a step of a task, or before an earlier restore. */
const whereTo = (at: CheckpointInfo): string => at.kind === 'restore' ? 'how it was before an earlier restore' : `how it was before step ${String(at.step)} of ${at.note === '' ? 'a task' : `"${at.note}"`}`

/** What the person is told, and what a task records, of a restore: where to and what that changed. */
export const restoredWords = (at: CheckpointInfo): string => `Put the workspace back to ${whereTo(at)}.`

/** What the model reads at its next step after a restore: the files may be other than it left them. */
export const restoredForModel = (at: CheckpointInfo): string =>
  `The person put your workspace back to ${whereTo(at)}. Files you wrote or edited since may have changed or gone: list the files and read what you need again before you rely on them.`

export const NOT_KEPT_WORDS = 'The conversation could not be kept on this computer. Check that its disk has room, then send your message again.'
export const NOT_KEPT_NOTICE = 'The latest of this conversation could not be kept on this computer. Copy what you need before you close the agent.'
export const BROKE_WORDS = 'The agent could not go on with this task.'

export const NO_FILES_NOTICE = 'The workspace holds no files.'
export const GONE_NOTICE = 'That checkpoint is gone: the agent keeps only the newest ones.'
export const SAME_NOTICE = 'The workspace is already as it was then.'

export const NO_TASK_NOTICE = 'The agent is not working on a task now. Send your words as a message.'
export const LATE_NOTICE = 'The task had ended before it read your last words. Send them as a new message.'

export function createAgentHost (deps: HostDeps): AgentHost {
  const { store, post } = deps
  const { workspace } = deps
  let running: Running | undefined

  const postWorkspace = async (): Promise<void> => {
    if (workspace === undefined) return
    post({ type: 'workspace', files: await workspace.files(), checkpoints: await workspace.checkpoints() })
  }
  workspace?.onChange(() => { postWorkspace().catch((error: unknown) => { console.error('[orivon-agent]', error) }) })

  const postList = async (): Promise<void> => { post({ type: 'list', conversations: await store.list(), usage: await store.usage() }) }
  /** Says the mode the agent is in as the page reads it now, Manual when the page gives none or cannot read it, for the panel to word what the agent does by it. */
  const postMode = async (): Promise<void> => {
    const read: unknown = await deps.mode?.().catch(() => undefined)
    post({ type: 'mode', mode: isAgentMode(read) ? read : FALLBACK_MODE })
  }
  const keep = async (conversation: StoredConversation): Promise<void> => {
    const { dropped } = await store.save(conversation)
    if (dropped > 0) post({ type: 'notice', text: droppedNotice(dropped) })
  }
  const failed = (id: string | null, code: 'no-model' | 'busy' | 'full' | 'provider' | 'unavailable', message: string, panel?: string): void => { post({ type: 'failed', id, code, message, ...answerTo(panel) }) }

  /** Writes `conversation` after the writes before it, unless the person has deleted it meanwhile; the panel is shown it either way. */
  function write (turn: Running, conversation: StoredConversation, andPost = true): Promise<void> {
    turn.conversation = conversation
    turn.saving = turn.saving.then(async () => {
      if (turn.removed) return
      // A conversation that cannot be stored is still shown: the answer is not lost with it.
      await keep(conversation).catch((error: unknown) => {
        console.error('[orivon-agent]', error)
        post({ type: 'notice', text: NOT_KEPT_NOTICE })
      })
      if (andPost) post({ type: 'conversation', conversation, streaming: turn.task?.live() ?? '' })
    }).catch((error: unknown) => { console.error('[orivon-agent]', error) })
    return turn.saving
  }

  /** Takes the one place there is for a task, at once and before anything is awaited, so two sends cannot both start. */
  async function send (given: string | null, text: string, panel: string | undefined): Promise<void> {
    if (running !== undefined) { failed(running.id, 'busy', 'The agent is still working.', panel); return }
    const turn: Running = { id: given ?? deps.newId(), conversation: undefined, task: undefined, stopWanted: false, removed: false, saving: Promise.resolve() }
    running = turn
    let kept = false
    try {
      post({ type: 'busy', id: turn.id })
      const now = deps.now()
      const stored = given === null ? undefined : await store.get(given)
      if (given !== null && stored === undefined) { failed(given, 'unavailable', 'That conversation is gone.', panel); return }
      // A conversation that its task records fill gives them up, older first, before it refuses the person's words.
      const held = stored === undefined ? undefined : makeRoom(stored)
      if (held !== undefined && !hasRoom(held)) { failed(given, 'full', 'This conversation is full. Start a new one.', panel); return }
      const base = held ?? { id: turn.id, title: titleOf(text), createdAt: now, updatedAt: now, messages: [] }
      const conversation: StoredConversation = { ...base, updatedAt: now, messages: [...base.messages, { role: 'user', text }] }
      await keep(conversation)
      kept = true
      const removed = (stored?.tasks?.length ?? 0) - (held?.tasks?.length ?? 0)
      if (removed > 0) post({ type: 'notice', text: tasksDroppedNotice(removed) })
      post({ type: 'conversation', conversation, streaming: '', ...answerTo(panel) })
      await postList()
      const model = await deps.model().catch(() => null)
      if (model === null) { failed(conversation.id, 'no-model', describeFailure('denied')); return }
      if (await hasNoModel(model)) { failed(conversation.id, 'no-model', NO_MODEL_WORDS); return }
      if (await hasNoToolModel(model)) { failed(conversation.id, 'no-model', NO_TOOLS_WORDS); return }
      await work(turn, conversation, model)
    } catch (error) {
      console.error('[orivon-agent]', error)
      failed(turn.id, 'unavailable', kept ? BROKE_WORDS : NOT_KEPT_WORDS, panel)
    } finally {
      running = undefined
    }
  }

  async function work (turn: Running, conversation: StoredConversation, model: ModelHandle): Promise<void> {
    const started: StoredTask = { id: deps.newId(), after: conversation.messages.length - 1, state: 'running', startedAt: deps.now(), tokens: 0, steps: [] }
    await write(turn, withTask(conversation, started))
    const prompt = conversation.messages[conversation.messages.length - 1]?.text ?? ''
    let step = 0
    const scope = { task: started.id, note: titleOf(prompt), step: () => step }
    const own = workspace === undefined ? [] : [...createWorkspaceTools(workspace, scope), ...deps.build === undefined ? [] : createBuildTools(workspace, scope, deps.build)]
    const [made, images] = await Promise.all([deps.codes?.tools().catch(() => undefined), readsPictures(model)])
    const ofCodes = made?.tools ?? []
    const planned = ofCodes.some((tool) => tool.name === PLAN_TOOL)
    const readMode = deps.mode
    const modes: ModeSource | undefined = readMode === undefined ? undefined : {
      // A host that gives no mode, a failure and an answer that is none of the four all leave the agent told Manual, which says the most about what is asked.
      read: async () => { const mode: unknown = await readMode().catch(() => undefined); return isAgentMode(mode) ? mode : FALLBACK_MODE },
      instructions: (mode) => instructionsFor({ planned, notAllowed: made?.notAllowed ?? [], off: made?.off ?? [], mode }),
      asks: made?.asks ?? new Map()
    }
    const task = startTask({
      id: started.id,
      after: started.after,
      history: conversation.messages.slice(0, -1),
      streamFn: respondStreamFn({ model, conversationId: conversation.id, outputLimit: () => MAX_OUTPUT_TOKENS, images }),
      images,
      instructions: instructionsFor({ planned, notAllowed: made?.notAllowed ?? [], off: made?.off ?? [] }),
      ...(modes === undefined ? {} : { modes }),
      tools: [...own, ...ofCodes, ...deps.tools?.() ?? []],
      stepped: (number) => { step = number },
      now: deps.now,
      delta: (piece) => { post({ type: 'delta', id: conversation.id, text: piece }) },
      changed: (record) => { void write(turn, withTask(turn.conversation ?? conversation, record)) }
    }, prompt)
    turn.task = task
    if (turn.stopWanted) task.stop()
    const result = await task.done
    await turn.saving
    if (turn.removed) { post({ type: 'busy', id: null }); await postList(); return }
    const messages = result.answer === null ? conversation.messages : [...conversation.messages, { role: 'assistant' as const, text: result.answer.text, ...(result.answer.cut ? { cut: true as const } : {}) }]
    const saved = withTask({ ...(turn.conversation ?? conversation), updatedAt: deps.now(), messages }, result.task)
    await write(turn, saved)
    if (result.error !== undefined) failed(conversation.id, 'provider', describeFailure(result.error))
    if (result.unread.length > 0) post({ type: 'notice', text: LATE_NOTICE })
    post({ type: 'done', id: conversation.id, stopReason: result.stopReason })
    await postList()
  }

  /** Puts the workspace back to checkpoint `seq`. A task under way is paused first and records the restore and tells the model; with none, the restore is recorded in the latest task of conversation `id`. */
  async function restore (seq: number, id: string | null): Promise<void> {
    if (workspace === undefined) return
    const turn = running
    turn?.task?.pause()
    const result = await workspace.restore(seq)
    if (!result.ok) { post({ type: 'notice', text: result.reason === 'gone' ? GONE_NOTICE : SAME_NOTICE }); return }
    const shown = restoredWords(result.restored)
    post({ type: 'notice', text: shown })
    if (turn?.task?.restored(shown, restoredForModel(result.restored)) === true) return
    const target = turn !== undefined ? undefined : id === null ? undefined : await store.get(id)
    const last = target?.tasks?.at(-1)
    if (target === undefined || last === undefined) return
    const recorded = withTask({ ...target, updatedAt: deps.now() }, { ...last, steps: [...last.steps, { kind: 'restore', text: shown }] })
    await keep(recorded)
    post({ type: 'conversation', conversation: recorded, streaming: '' })
  }

  return {
    handle: async (message) => {
      switch (message.type) {
        case 'hello':
          post({ type: 'ready', busy: running?.id ?? null })
          await postMode()
          await postList()
          await postWorkspace()
          return
        case 'workspace':
          await postWorkspace()
          return
        case 'mode':
          await postMode()
          return
        case 'restore':
          await restore(message.seq, message.id)
          return
        case 'export': {
          const files = await workspace?.readAll() ?? []
          if (files.length === 0) post({ type: 'notice', text: NO_FILES_NOTICE })
          else post({ type: 'export-files', files })
          return
        }
        case 'open': {
          const conversation = running?.id === message.id && running.conversation !== undefined ? running.conversation : await store.get(message.id)
          if (conversation === undefined) failed(message.id, 'unavailable', 'That conversation is gone.')
          else post({ type: 'conversation', conversation, streaming: running?.id === message.id ? running.task?.live() ?? '' : '', ...answerTo(message.panel) })
          return
        }
        case 'send':
          await send(message.id, message.text, message.panel)
          return
        case 'stop':
          if (running !== undefined) { running.stopWanted = true; running.task?.stop() }
          return
        case 'pause':
          running?.task?.pause()
          return
        case 'resume':
          running?.task?.resume()
          return
        case 'steer':
          if (running?.task?.steer(message.text) !== true) post({ type: 'notice', text: NO_TASK_NOTICE })
          return
        case 'remove':
          if (running?.id === message.id) {
            running.removed = true
            running.stopWanted = true
            running.task?.stop()
            await running.saving
          }
          await store.remove(message.id)
          await postList()
      }
    }
  }
}

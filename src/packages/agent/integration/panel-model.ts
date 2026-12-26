// What the built-in agent's panel shows, as a function of what has happened: the messages of its hidden page and what the person pressed.
// Pure, so the rules (which conversation an answer belongs to, when the person can send or must stop) run under plain vitest.
import type { AgentMode } from '../../../contracts/index.js'
import { describeFailure } from './answer.js'
import { MAX_CONVERSATIONS, MAX_STORED_BYTES, isOpen } from './bounds.js'
import type { CallEnd, ConversationSummary, StoredConversation, StoredStep, StoredTask, TaskState } from './bounds.js'
import { PLAN_TOOL, callLabel } from './codes/names.js'
import type { HostMessage } from './protocol.js'
import type { Usage } from './store.js'
import { MAX_WORKSPACE_BYTES, MAX_WORKSPACE_FILES } from './workspace/bounds.js'
import type { CheckpointInfo, FileInfo } from './workspace/store.js'

/** What the panel shows of the workspace. */
export interface WorkspaceView {
  readonly files: readonly FileInfo[]
  /** Newest first. */
  readonly checkpoints: readonly CheckpointInfo[]
}

export type PanelView = 'chat' | 'list' | 'files' | 'record'

export interface PanelState {
  readonly view: PanelView
  readonly connected: boolean
  readonly conversations: readonly ConversationSummary[]
  readonly usage: Usage | null
  /** The conversation on show; null is one the person has not started yet. */
  readonly current: StoredConversation | null
  /** The answer being written, for the conversation it belongs to. */
  readonly streaming: { readonly id: string, readonly text: string } | null
  /** A task is under way: the person can stop, pause or steer it and cannot send another message. */
  readonly busy: boolean
  /** The conversation the task under way works in, as the hidden page last said, or null. */
  readonly running: string | null
  /** How many times the person has added words to the task under way. */
  readonly steered: number
  /** The agent's files and checkpoints, or null while it has not said. */
  readonly workspace: WorkspaceView | null
  /** The checkpoint the person is being asked about restoring. */
  readonly restoring: number | null
  /** The reasoning of the steps the person has opened on the cards, each named by `thinkingKey`: a card is drawn again at every change, and keeps these open. */
  readonly unfolded: readonly string[]
  /** The panel asked for the files to save them as a folder, and has not been answered by the browser yet. */
  readonly exporting: boolean
  /** How the last save as a folder ended, in words. */
  readonly exported: string | null
  readonly notice: string | null
  readonly error: string | null
  /** The mode the person has put the agent in, as the hidden page last said: Manual until it says. */
  readonly mode: AgentMode
}

export type PanelEvent =
  /** `mine`: the message answers what this panel asked. */
  | { readonly kind: 'host', readonly message: HostMessage, readonly mine?: boolean }
  | { readonly kind: 'sent' }
  | { readonly kind: 'steered' }
  | { readonly kind: 'new' }
  | { readonly kind: 'show', readonly view: PanelView }
  | { readonly kind: 'ask-restore', readonly seq: number }
  | { readonly kind: 'drop-restore' }
  | { readonly kind: 'unfold', readonly key: string, readonly open: boolean }
  | { readonly kind: 'exporting' }
  | { readonly kind: 'exported', readonly words: string }
  | { readonly kind: 'dismiss' }

export const INITIAL: PanelState = {
  view: 'chat', connected: false, conversations: [], usage: null, current: null, streaming: null, busy: false, running: null, steered: 0,
  workspace: null, restoring: null, unfolded: [], exporting: false, exported: null, notice: null, error: null, mode: 'manual'
}

function fromHost (state: PanelState, message: HostMessage, mine: boolean): PanelState {
  switch (message.type) {
    case 'up': return state
    case 'ready': return { ...state, connected: true, busy: message.busy !== null, running: message.busy }
    case 'busy': return { ...state, busy: message.id !== null, running: message.id, steered: message.id === null ? 0 : state.steered }
    case 'list': {
      // A conversation on show that the list no longer holds was deleted, by the person or to make room.
      const current = state.current !== null && message.conversations.some((each) => each.id === state.current?.id) ? state.current : null
      return { ...state, connected: true, conversations: message.conversations, usage: message.usage, current, streaming: current === null ? null : state.streaming }
    }
    case 'conversation': {
      // Only what this panel asked for moves it: a change to a task under way updates the conversation on show and leaves the person where they are.
      const same = state.current?.id === message.conversation.id
      if (!mine && !same) return state
      return {
        ...state,
        // The record of a task is read while it runs, so opening the conversation it belongs to leaves it on show.
        view: !mine ? state.view : state.view === 'record' && same ? 'record' : 'chat',
        current: message.conversation,
        streaming: message.streaming === '' ? null : { id: message.conversation.id, text: message.streaming }
      }
    }
    case 'delta':
      if (state.current?.id !== message.id) return state
      return { ...state, streaming: { id: message.id, text: `${state.streaming?.id === message.id ? state.streaming.text : ''}${message.text}` } }
    case 'done': return { ...state, busy: false, running: null, steered: 0, streaming: state.streaming?.id === message.id ? null : state.streaming }
    case 'failed': {
      // A refused request leaves the task under way as it was.
      if (state.running !== null && (message.code === 'busy' || message.id !== state.running)) return { ...state, error: message.message }
      return { ...state, busy: false, running: null, steered: 0, error: message.message, streaming: message.id !== null && state.streaming?.id === message.id ? null : state.streaming }
    }
    case 'notice': return { ...state, notice: message.text, exporting: false }
    case 'workspace': return {
      ...state,
      workspace: { files: message.files, checkpoints: message.checkpoints },
      restoring: message.checkpoints.some((each) => each.seq === state.restoring) ? state.restoring : null
    }
    case 'export-files': return state
    case 'mode': return { ...state, mode: message.mode }
  }
}

/** The words of a send the hidden page has not taken yet, and what to put back in the box when it says it will not. */
export function heldWords (held: string | null, message: HostMessage, panel: string): { readonly held: string | null, readonly restore: string | null } {
  if (message.type === 'conversation' && message.for === panel) return { held: null, restore: null }
  if (message.type === 'failed' && message.for === panel) return { held: null, restore: held }
  return { held, restore: null }
}

export function reduce (state: PanelState, event: PanelEvent): PanelState {
  switch (event.kind) {
    case 'host': return fromHost(state, event.message, event.mine === true)
    case 'sent': return { ...state, busy: true, steered: 0, error: null }
    case 'steered': return { ...state, steered: state.steered + 1 }
    case 'new': return { ...state, view: 'chat', current: null, streaming: null, error: null }
    case 'show': return { ...state, view: event.view, restoring: null }
    case 'ask-restore': return { ...state, restoring: event.seq }
    case 'drop-restore': return { ...state, restoring: null }
    case 'unfold': return { ...state, unfolded: event.open ? [...state.unfolded.filter((each) => each !== event.key), event.key] : state.unfolded.filter((each) => each !== event.key) }
    case 'exporting': return { ...state, exporting: true, exported: null }
    case 'exported': return { ...state, exporting: false, exported: event.words }
    case 'dismiss': return { ...state, notice: null, error: null }
  }
}

export interface Shown {
  readonly role: 'user' | 'assistant'
  readonly text: string
  /** Still being written. */
  readonly live: boolean
  readonly cut: boolean
}

/** The messages of the conversation on show, with the answer being written at the end. */
export function shownMessages (state: PanelState): readonly Shown[] {
  const kept = (state.current?.messages ?? []).map((message): Shown => ({ role: message.role, text: message.text, live: false, cut: message.cut === true }))
  return state.streaming !== null && state.streaming.id === state.current?.id ? [...kept, { role: 'assistant', text: state.streaming.text, live: true, cut: false }] : kept
}

/** Whether the agent is waiting for the AI model: a task is under way, nothing is being written, and it is not paused between steps. */
export const waiting = (state: PanelState): boolean => state.busy && state.streaming === null && latestTask(state)?.state !== 'paused'

/** A size in the unit that reads best. */
export const kib = (bytes: number): string => bytes < 1024 ? `${String(bytes)} B` : `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`

/** How much the agent keeps, against what it may keep. */
export function usageLine (usage: Usage | null): string {
  if (usage === null) return ''
  return `${String(usage.conversations)} of ${String(MAX_CONVERSATIONS)} conversations, ${kib(usage.bytes)} of ${String(MAX_STORED_BYTES / (1024 * 1024))} MiB`
}

export const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`
const modelSteps = (task: StoredTask): number => task.steps.filter((step) => step.kind === 'model').length

/** The task the conversation on show ran last, or null. */
export const latestTask = (state: PanelState): StoredTask | null => state.current?.tasks?.at(-1) ?? null

/** What the person can do with the task under way: pause it while it runs, resume it while it is paused. */
export function taskControl (state: PanelState): 'running' | 'paused' | null {
  const task = latestTask(state)
  if (!state.busy || task === null || !isOpen(task.state)) return null
  return task.state === 'paused' ? 'paused' : 'running'
}

export interface ShownCall {
  readonly name: string
  readonly outcome: CallEnd
  readonly summary: string
}

export type ShownStep =
  /** `thinking`: the reasoning the model gave in the step, as plain text, or '' when it gave none. `thoughtUnshared`: present when it thought and its connection did not share the words, so there is none to read. */
  | { readonly kind: 'model', readonly label: string, readonly text: string, readonly thinking: string, readonly thoughtUnshared?: true, readonly calls: readonly ShownCall[] }
  | { readonly kind: 'steer' | 'restore', readonly label: string, readonly text: string }

export interface ShownTask {
  readonly id: string
  readonly state: TaskState
  readonly heading: string
  /** Why a failed or cut off task could not go on, read from the stored task, so it is there when the panel is opened again; null for any other task. */
  readonly failure: string | null
  readonly tokens: string
  readonly steps: readonly ShownStep[]
  /** How many of the first steps no longer hold their words. */
  readonly compacted: number
  /** Words the person added that no step has read yet. */
  readonly unread: number
}

/** Why a task whose last step ran into the model's output limit ended. */
export const CUT_WORDS = 'The model reached its output limit, so its last step was cut off. Ask it to go on, and to write a long file in parts.'

/** What the card of a task says when the words of its first `steps` steps are no longer kept. */
export const compactedWords = (steps: number): string => `The words of ${steps === 1 ? 'the first step' : `the first ${String(steps)} steps`} are not kept, only the calls they made.`

/** The word for how a call stands, on the task card and in the Record. */
export const CALL_WORDS: Readonly<Record<CallEnd, string>> = { pending: 'running', ok: 'done', error: 'failed', declined: 'declined' }

/**
 * Whether a task that ended on its own got nowhere because the person said no: its last call was declined and no call but a plan ended well. A plan the person
 * allowed is a promise and not work, so it does not count; what the agent's own tools did (a file it wrote) does.
 */
export function endedOnNo (task: StoredTask): boolean {
  if (task.state !== 'done') return false
  const calls = task.steps.flatMap((step) => step.kind === 'model' ? step.calls : [])
  return calls.at(-1)?.outcome === 'declined' && !calls.some((call) => call.outcome === 'ok' && call.name !== PLAN_TOOL)
}

/** The words that head a task: how it stands or ended, and how far it got. */
export function taskHeading (task: StoredTask): string {
  const steps = plural(modelSteps(task), 'step')
  switch (task.state) {
    case 'running': return `Working: ${steps} so far`
    case 'paused': return `Paused after ${steps}`
    case 'done': return endedOnNo(task) ? `Nothing done after ${steps}: you said no` : `Done in ${steps}`
    case 'stopped': return `${task.interrupted === true ? 'Stopped when the agent was closed' : 'Stopped'} after ${steps}`
    // A record may carry how a task ended at a limit of steps or of tokens; a task that runs now has none, so these only draw one that was kept.
    case 'step-limit': return `Stopped at a step limit after ${steps}`
    case 'token-limit': return `Stopped at a token limit after ${steps}`
    case 'failed': return `Failed after ${steps}`
  }
}

const hasCalls = (step: StoredStep): boolean => step.kind === 'model' && step.calls.length > 0
const hasThinking = (step: StoredStep): boolean => step.kind === 'model' && (step.thinking ?? '') !== ''

/**
 * The line under a step whose reasoning the model did not share: plain, with nothing to open. A plain answer that was thought about this way still gets no card,
 * since a card for it would hold a heading and this line and nothing to read; the card of a task of more steps says it under each step it applies to.
 */
export const THOUGHT_WORDS = { label: 'Thought', note: 'This connection does not share the model\'s reasoning.' } as const

/** What names the disclosure of a step's reasoning on the card of a task, so the card keeps it open when it is drawn again. */
export const thinkingKey = (task: string, step: number): string => `${task}:${String(step)}`

/** Whether a task is worth a card: a plain answer to a message needs none, and the answer itself says if it was stopped. A step with reasoning to read is more than an answer, a task the person has added words to gets a card at once, to show them waiting, and a task that failed gets one to say why, which no answer does. */
export function worthShowing (task: StoredTask): boolean {
  return task.state === 'failed' || task.steps.length >= 2 || task.steps.some((step) => step.kind !== 'model' || hasCalls(step) || hasThinking(step)) ||
    task.state === 'paused' || task.state === 'step-limit' || task.state === 'token-limit' || task.interrupted === true
}

/** A task of one step with no call is its own answer, which the conversation shows under the card, so the card does not say its words again. */
const isPlainAnswer = (task: StoredTask): boolean => task.steps.length === 1 && task.steps.every((step) => step.kind === 'model' && step.calls.length === 0)

function shownTask (task: StoredTask, steered: number): ShownTask {
  const answered = isPlainAnswer(task)
  let number = 0
  const steps = task.steps.map((step): ShownStep => {
    if (step.kind === 'steer') return { kind: 'steer', label: 'You added', text: step.text }
    if (step.kind === 'restore') return { kind: 'restore', label: 'You restored', text: step.text }
    number += 1
    return { kind: 'model', label: `Step ${String(number)}`, text: answered ? '' : step.text, thinking: step.thinking ?? '', ...(step.thoughtUnshared === true && (step.thinking ?? '') === '' ? { thoughtUnshared: true as const } : {}), calls: step.calls.map((call) => ({ name: callLabel(call.name), outcome: call.outcome, summary: call.summary })) }
  })
  const read = task.steps.filter((step) => step.kind === 'steer').length
  const why = task.state === 'failed' ? describeFailure(task.error ?? '') : task.cut === true ? CUT_WORDS : null
  return { id: task.id, state: task.state, heading: taskHeading(task), failure: why, tokens: `${task.tokens.toLocaleString('en-US')} tokens`, steps, compacted: task.compacted ?? 0, unread: isOpen(task.state) ? Math.max(0, steered - read) : 0 }
}

export type ShownItem =
  | { readonly kind: 'message', readonly message: Shown }
  | { readonly kind: 'task', readonly task: ShownTask }

/** The conversation on show in order: each message, a task's card after the message that began it, and the answer being written last. */
export function shownItems (state: PanelState): readonly ShownItem[] {
  const messages = shownMessages(state)
  const tasks = state.current?.tasks ?? []
  return messages.flatMap((message, index): ShownItem[] => [
    { kind: 'message', message },
    ...tasks.filter((task) => task.after === index && (worthShowing(task) || (task === tasks.at(-1) && state.steered > 0 && isOpen(task.state)))).map((task): ShownItem => ({ kind: 'task', task: shownTask(task, task === tasks.at(-1) ? state.steered : 0) }))
  ])
}

const mib = (bytes: number): string => `${String(bytes / (1024 * 1024))} MiB`

/** How much the workspace holds, against what it may hold. */
export function workspaceLine (workspace: WorkspaceView | null): string {
  if (workspace === null) return ''
  const bytes = workspace.files.reduce((sum, file) => sum + file.bytes, 0)
  return `${String(workspace.files.length)} of ${String(MAX_WORKSPACE_FILES)} files, ${kib(bytes)} of ${mib(MAX_WORKSPACE_BYTES)}`
}

/** The first words of a checkpoint: what it was taken before. */
export const checkpointTitle = (info: CheckpointInfo): string =>
  info.kind === 'restore' ? 'Before a restore' : `Before step ${String(info.step)} of ${info.note === '' ? 'a task' : `"${info.note}"`}`

const named = (count: number, paths: readonly string[], word: string): string =>
  `${word} ${String(count)} (${paths.join(', ')}${count > paths.length ? ', ...' : ''})`

/** What the step after a checkpoint (or the restore) changed, by files added, changed and removed. */
export function checkpointChanges (info: CheckpointInfo): string {
  const parts = [
    ...(info.added > 0 ? [named(info.added, info.paths.added, 'Added')] : []),
    ...(info.changed > 0 ? [named(info.changed, info.paths.changed, 'Changed')] : []),
    ...(info.removed > 0 ? [named(info.removed, info.paths.removed, 'Removed')] : [])
  ]
  return parts.length === 0 ? 'No file changed.' : `${parts.join('; ')}.`
}

/** The question before a restore: where to, what it does to the files now, and that it can be undone. */
export function restoreQuestion (info: CheckpointInfo): string {
  const { removed, restored, reverted } = info.effect
  const does = [
    ...(removed > 0 ? [`${plural(removed, 'file')} will be removed`] : []),
    ...(restored > 0 ? [`${plural(restored, 'file')} will come back`] : []),
    ...(reverted > 0 ? [`${plural(reverted, 'file')} will go back to the earlier text`] : [])
  ]
  const to = info.kind === 'restore' ? 'how it was before that restore' : `how it was ${checkpointTitle(info).replace(/^Before/, 'before')}`
  return `Put the workspace back to ${to}? ${does.length === 0 ? 'Nothing would change.' : `${does.join(', ')}.`} What it holds now is kept as a checkpoint, so you can undo this.`
}

// What the built-in agent's panel shows, as a function of what has happened: the messages of its hidden page and what the person pressed.
// Pure, so the rules (which conversation an answer belongs to, when the person can send or must stop) run under plain vitest.
import { MAX_CONVERSATIONS, MAX_STORED_BYTES, isOpen } from './bounds.js'
import type { ConversationSummary, StoredConversation, StoredStep, StoredTask, TaskState } from './bounds.js'
import { MAX_TASK_STEPS, MAX_TASK_TOKENS } from './budget.js'
import type { HostMessage } from './protocol.js'
import type { Usage } from './store.js'

export interface PanelState {
  readonly view: 'chat' | 'list'
  readonly connected: boolean
  readonly conversations: readonly ConversationSummary[]
  readonly usage: Usage | null
  /** The conversation on show; null is one the person has not started yet. */
  readonly current: StoredConversation | null
  /** The answer being written, for the conversation it belongs to. */
  readonly streaming: { readonly id: string, readonly text: string } | null
  /** A task is under way: the person can stop, pause or steer it and cannot send another message. */
  readonly busy: boolean
  /** How many times the person has added words to the task under way. */
  readonly steered: number
  readonly notice: string | null
  readonly error: string | null
}

export type PanelEvent =
  | { readonly kind: 'host', readonly message: HostMessage }
  | { readonly kind: 'sent' }
  | { readonly kind: 'steered' }
  | { readonly kind: 'new' }
  | { readonly kind: 'show', readonly view: 'chat' | 'list' }
  | { readonly kind: 'dismiss' }

export const INITIAL: PanelState = { view: 'chat', connected: false, conversations: [], usage: null, current: null, streaming: null, busy: false, steered: 0, notice: null, error: null }

function fromHost (state: PanelState, message: HostMessage): PanelState {
  switch (message.type) {
    case 'up': return state
    case 'ready': return { ...state, connected: true, busy: message.busy !== null }
    case 'list': {
      // A conversation on show that the list no longer holds was deleted, by the person or to make room.
      const current = state.current !== null && message.conversations.some((each) => each.id === state.current?.id) ? state.current : null
      return { ...state, connected: true, conversations: message.conversations, usage: message.usage, current, streaming: current === null ? null : state.streaming }
    }
    case 'conversation':
      return {
        ...state,
        view: 'chat',
        current: message.conversation,
        streaming: message.streaming === '' ? null : { id: message.conversation.id, text: message.streaming }
      }
    case 'delta':
      if (state.current?.id !== message.id) return state
      return { ...state, streaming: { id: message.id, text: `${state.streaming?.id === message.id ? state.streaming.text : ''}${message.text}` } }
    case 'done': return { ...state, busy: false, steered: 0, streaming: state.streaming?.id === message.id ? null : state.streaming }
    case 'failed': return { ...state, busy: false, steered: 0, error: message.message, streaming: message.id !== null && state.streaming?.id === message.id ? null : state.streaming }
    case 'notice': return { ...state, notice: message.text }
  }
}

export function reduce (state: PanelState, event: PanelEvent): PanelState {
  switch (event.kind) {
    case 'host': return fromHost(state, event.message)
    case 'sent': return { ...state, busy: true, steered: 0, error: null }
    case 'steered': return { ...state, steered: state.steered + 1 }
    case 'new': return { ...state, view: 'chat', current: null, streaming: null, error: null }
    case 'show': return { ...state, view: event.view }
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

const kib = (bytes: number): string => bytes < 1024 ? `${String(bytes)} B` : `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KiB`

/** How much the agent keeps, against what it may keep. */
export function usageLine (usage: Usage | null): string {
  if (usage === null) return ''
  return `${String(usage.conversations)} of ${String(MAX_CONVERSATIONS)} conversations, ${kib(usage.bytes)} of ${String(MAX_STORED_BYTES / (1024 * 1024))} MiB`
}

const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`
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
  readonly outcome: 'pending' | 'ok' | 'error'
  readonly summary: string
}

export type ShownStep =
  | { readonly kind: 'model', readonly label: string, readonly text: string, readonly calls: readonly ShownCall[] }
  | { readonly kind: 'steer', readonly label: string, readonly text: string }

export interface ShownTask {
  readonly id: string
  readonly state: TaskState
  readonly heading: string
  readonly tokens: string
  readonly steps: readonly ShownStep[]
  /** Words the person added that no step has read yet. */
  readonly unread: number
}

/** The words that head a task: how it stands or ended, and how far it got. */
export function taskHeading (task: StoredTask): string {
  const steps = plural(modelSteps(task), 'step')
  switch (task.state) {
    case 'running': return `Working: ${steps} so far`
    case 'paused': return `Paused after ${steps}`
    case 'done': return `Done in ${steps}`
    case 'stopped': return `${task.interrupted === true ? 'Stopped when the agent was closed' : 'Stopped'} after ${steps}`
    case 'step-limit': return `Stopped at the step limit of ${String(MAX_TASK_STEPS)} after ${steps}`
    case 'token-limit': return `Stopped at the token limit of ${MAX_TASK_TOKENS.toLocaleString('en-US')} after ${steps}`
    case 'failed': return `Failed after ${steps}`
  }
}

const hasCalls = (step: StoredStep): boolean => step.kind === 'model' && step.calls.length > 0

/** Whether a task is worth a card: a plain answer to a message needs none, and the answer itself says if it was stopped. A task the person has added words to gets one at once, to show them waiting. */
export function worthShowing (task: StoredTask): boolean {
  return task.steps.length >= 2 || task.steps.some((step) => step.kind === 'steer' || hasCalls(step)) ||
    task.state === 'paused' || task.state === 'step-limit' || task.state === 'token-limit' || task.interrupted === true
}

function shownTask (task: StoredTask, steered: number): ShownTask {
  let number = 0
  const steps = task.steps.map((step): ShownStep => {
    if (step.kind === 'steer') return { kind: 'steer', label: 'You added', text: step.text }
    number += 1
    return { kind: 'model', label: `Step ${String(number)}`, text: step.text, calls: step.calls.map((call) => ({ name: call.name, outcome: call.outcome, summary: call.summary })) }
  })
  const read = task.steps.filter((step) => step.kind === 'steer').length
  return { id: task.id, state: task.state, heading: taskHeading(task), tokens: `${task.tokens.toLocaleString('en-US')} of ${MAX_TASK_TOKENS.toLocaleString('en-US')} tokens`, steps, unread: isOpen(task.state) ? Math.max(0, steered - read) : 0 }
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

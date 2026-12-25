// One task of the built-in agent: the loop of `pi-agent-core` run over the person's AI model, with no limit of its own on steps or tokens (it ends when the
// model has no more to do, when the person stops it or when the browser refuses a call), and with the person able to stop it, pause it between steps and add words to it. It runs in the agent's hidden page and reaches the model only through the stream function
// it is handed. Everything outside the loop (the clock, the tools, where the record goes) is handed in, so the tests drive it with a stream of their own.
import { Agent } from '@earendil-works/pi-agent-core'
import type { AgentEvent, AgentMessage, AgentTool, StreamFn } from '@earendil-works/pi-agent-core'
import { contentText } from '@earendil-works/pi-ai'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { INSTRUCTIONS } from './answer.js'
import { MAX_CALL_SUMMARY_CHARS, MAX_STEP_TEXT_CHARS, MAX_STEP_THINKING_CHARS, isFailureEnd, isOpen } from './bounds.js'
import type { FailureEnd, StoredCall, StoredMessage, StoredStep, StoredTask, TaskState } from './bounds.js'
import { MAX_CALLS_PER_STEP } from './budget.js'
import { boundContext } from './context.js'
import { cardOf, declinedOf, planOf } from './codes/results.js'
import { FALLBACK_MODE, counted, inMode } from './modes.js'
import type { ModeCounts, ModeSource } from './modes.js'
import { AGENT_MODEL } from './model-stream.js'
import { historyMessages } from './transcript.js'

export interface TaskDeps {
  readonly id: string
  /** The index, among the conversation's messages, of the one that starts the task. */
  readonly after: number
  /** The conversation's messages before it. */
  readonly history: readonly StoredMessage[]
  readonly streamFn: StreamFn
  /** What the model is told it is; the standing instructions when absent. */
  readonly instructions?: string
  /** Whether the model reads the pictures tools return: it decides how large each request counts, as the stream function decides what it carries. */
  readonly images?: boolean
  /** The tools the loop is handed; the model is offered these and no others. */
  readonly tools: readonly AgentTool<any>[]
  /** The mode the agent is in, read at the start of each request: it decides the instructions and the line on each tool that asks, never the tools. Without it a request is the transcript as it stands. */
  readonly modes?: ModeSource
  readonly now: () => number
  /** Each piece of the words being written. */
  readonly delta: (piece: string) => void
  /** The record of the task, after every change to it. */
  readonly changed: (task: StoredTask) => void
  /** A step of the model has just been recorded, counted from 1, and its tool calls are about to run. */
  readonly stepped?: (step: number) => void
}

export interface TaskResult {
  readonly task: StoredTask
  /** What the conversation keeps as the agent's last words, or null when there are none. `cut`: the agent did not finish them. */
  readonly answer: { readonly text: string, readonly cut: boolean } | null
  /** How the last request ended, or why the task did: `end`, `length`, `refused`, `cancelled` or `failed`. */
  readonly stopReason: string
  /** How the call to the model that ended a failed task ended it (`FAILURE_ENDS`). */
  readonly error?: FailureEnd
  /** Words the person added that no step read, because the task had already ended. */
  readonly unread: readonly string[]
}

export interface RunningTask {
  readonly done: Promise<TaskResult>
  /** Ends the task now: the request under way is withdrawn. */
  stop: () => void
  /** The step under way finishes and no next one starts, until `resume`. False when the task is not running. */
  pause: () => boolean
  resume: () => boolean
  /** Adds the person's words to the conversation, read at the next step. False when the task is not open. */
  steer: (text: string) => boolean
  /** Records at once that the person put the workspace back, and tells the model in `forModel` at its next step. False when the task is not open. */
  restored: (shown: string, forModel: string) => boolean
  /** The words of the step being written. */
  live: () => string
  tokens: () => number
}

type ModelStep = Extract<StoredStep, { kind: 'model' }>

const textOf = (message: AssistantMessage): string => contentText(message.content.filter((block) => block.type === 'text'), '')
/** The reasoning of a step, its runs one after another: what the person may read of how the step began, and never part of the step's words or of its answer. */
const thinkingOf = (message: AssistantMessage): string => message.content.flatMap((block) => block.type === 'thinking' && block.thinking.trim() !== '' ? [block.thinking.trim()] : []).join('\n\n').slice(0, MAX_STEP_THINKING_CHARS)
/** A thinking block with no text: the model thought and did not share its words (`model-stream.ts`). */
const isUnsharedThought = (block: AssistantMessage['content'][number]): boolean => block.type === 'thinking' && block.thinking === ''
const isModel = (step: StoredStep): step is ModelStep => step.kind === 'model'
/** A step the model did not finish and that asked for nothing, so no next step follows it (a call it could not carry is dropped before it arrives). */
const isCutOff = (message: AssistantMessage | undefined): boolean => message?.rawStopReason === 'length' && message.stopReason !== 'error' && !message.content.some((block) => block.type === 'toolCall')

export function startTask (deps: TaskDeps, prompt: string): RunningTask {
  const startedAt = deps.now()
  const steps: StoredStep[] = []
  const unread: string[] = []
  /** Words to the model about a restore, already recorded as a step when they were given. */
  const notes: string[] = []
  let state: TaskState = 'running'
  let tokens = 0
  let live = ''
  let stopRequested = false
  let paused = false
  let finished = false
  let prompted = false
  /** How many requests ran in each mode. */
  let ran: ModeCounts = {}
  let last: AssistantMessage | undefined
  let release: (() => void) | undefined

  const record = (): StoredTask => ({ id: deps.id, after: deps.after, state, startedAt, tokens, steps: [...steps], ...(Object.keys(ran).length === 0 ? {} : { modes: ran }) })
  const emit = (): void => { deps.changed(record()) }
  const modelSteps = (): number => steps.filter(isModel).length

  const earlier = historyMessages(deps.history, startedAt)
  const agent = new Agent({
    initialState: { systemPrompt: deps.instructions ?? INSTRUCTIONS, model: AGENT_MODEL, tools: [...deps.tools], messages: earlier },
    streamFn: deps.streamFn,
    // The loop keeps every message of the task; each request is made of them in the mode the agent is in as it begins, cut to fit (modes.ts, context.ts).
    transformContext: async (messages) => {
      const source = deps.modes
      if (source === undefined) return boundContext(messages, earlier.length, deps.images === true)
      const mode = await source.read().catch(() => FALLBACK_MODE)
      ran = counted(ran, mode)
      return boundContext(inMode(messages, mode, source), earlier.length, deps.images === true)
    },
    toolExecution: 'sequential',
    finishTurn: async ({ message }, signal) => {
      if (message.role !== 'assistant' || message.stopReason === 'error' || message.stopReason === 'aborted') return undefined
      // Another step follows when the model asked for a tool or the person added words; a pause holds it here, between steps.
      const more = message.content.some((block) => block.type === 'toolCall') || agent.hasQueuedMessages()
      if (!more) return undefined
      while (paused && !stopRequested && signal?.aborted !== true) await new Promise<void>((resolve) => { release = resolve })
      return stopRequested ? { action: 'end' } : undefined
    }
  })

  const onModelStep = (message: AssistantMessage): void => {
    last = message
    live = ''
    const spent = message.usage.input + message.usage.output
    const empty = message.content.every(isUnsharedThought) && spent === 0
    if ((message.stopReason === 'error' || message.stopReason === 'aborted') && empty) return
    tokens += spent
    const calls: StoredCall[] = message.content.flatMap((block) => block.type === 'toolCall' ? [{ id: block.id, name: block.name, outcome: 'pending' as const, summary: '' }] : []).slice(0, MAX_CALLS_PER_STEP)
    const thinking = thinkingOf(message)
    const unshared = thinking === '' && message.content.some(isUnsharedThought)
    steps.push({ kind: 'model', text: textOf(message).slice(0, MAX_STEP_TEXT_CHARS), calls, tokens: spent, ...(thinking === '' ? {} : { thinking }), ...(unshared ? { thoughtUnshared: true as const } : {}) })
    deps.stepped?.(modelSteps())
    emit()
  }

  const onToolEnd = (event: Extract<AgentEvent, { type: 'tool_execution_end' }>): void => {
    const index = steps.findLastIndex((step) => isModel(step) && step.calls.some((call) => call.id === event.toolCallId))
    const step = steps[index]
    if (step === undefined || !isModel(step)) return
    // A call of a code shows the person its outcome in words of its own, never what it answered.
    const summary = (cardOf(event.result?.details) ?? contentText(Array.isArray(event.result?.content) ? event.result.content : [], '\n')).slice(0, MAX_CALL_SUMMARY_CHARS)
    const plan = planOf(event.result?.details)
    const outcome = declinedOf(event.result?.details) ? 'declined' as const : event.isError ? 'error' as const : 'ok' as const
    steps[index] = { ...step, calls: step.calls.map((call) => call.id === event.toolCallId ? { ...call, outcome, summary, ...(plan === null ? {} : { plan }) } : call) }
    emit()
  }

  const onMessageEnd = (message: AgentMessage): void => {
    if (message.role === 'assistant') { onModelStep(message); return }
    if (message.role !== 'user') return
    if (!prompted) { prompted = true; return }
    const text = typeof message.content === 'string' ? message.content : contentText(message.content, '\n')
    const note = notes.indexOf(text)
    if (note >= 0) { notes.splice(note, 1); return }
    const at = unread.indexOf(text)
    if (at >= 0) unread.splice(at, 1)
    steps.push({ kind: 'steer', text: text.slice(0, MAX_STEP_TEXT_CHARS) })
    emit()
  }

  agent.subscribe((event) => {
    switch (event.type) {
      case 'message_start':
        if (event.message.role === 'assistant') live = ''
        break
      case 'message_update':
        if (event.assistantMessageEvent.type === 'text_delta') { live += event.assistantMessageEvent.delta; deps.delta(event.assistantMessageEvent.delta) }
        break
      case 'message_end':
        onMessageEnd(event.message)
        break
      case 'tool_execution_end':
        onToolEnd(event)
        break
    }
  })

  const ending = (): { state: TaskState, error?: FailureEnd } => {
    if (stopRequested) return { state: 'stopped' }
    if (last?.stopReason === 'aborted') return { state: 'stopped' }
    if (isCutOff(last)) return { state: 'token-limit' }
    if (last?.stopReason === 'error') {
      const code = isFailureEnd(last.errorMessage) ? last.errorMessage : 'unavailable'
      // The browser ending the agent's calls (its Stop, or the switch for AI agents) is a stop, not a fault.
      return code === 'closed' ? { state: 'stopped' } : { state: 'failed', error: code }
    }
    return { state: 'done' }
  }

  const answerOf = (ended: TaskState): TaskResult['answer'] => {
    if (last === undefined) return null
    const text = textOf(last)
    const broken = last.stopReason === 'error' || last.stopReason === 'aborted'
    if (ended === 'token-limit') return text === '' ? null : { text, cut: true }
    if (ended === 'done') return text === '' ? null : { text, cut: last.rawStopReason === 'length' || last.rawStopReason === 'refused' }
    return broken && text !== '' ? { text, cut: true } : null
  }

  const done = agent.prompt(prompt).catch(() => {}).then((): TaskResult => {
    finished = true
    const { state: ended, error } = ending()
    state = ended
    paused = false
    const stopReason = ended === 'token-limit' ? 'length' : ended === 'done' ? (last?.rawStopReason ?? 'end') : ended === 'stopped' ? 'cancelled' : 'failed'
    const result: TaskResult = { task: { ...record(), ...(ended === 'token-limit' ? { cut: true as const } : {}), ...(error === undefined ? {} : { error }) }, answer: answerOf(ended), stopReason, unread: [...unread], ...(error === undefined ? {} : { error }) }
    deps.changed(result.task)
    return result
  })

  return {
    done,
    stop: () => {
      if (finished || stopRequested) return
      stopRequested = true
      agent.clearAllQueues()
      agent.abort()
      release?.()
    },
    pause: () => {
      if (finished || state !== 'running') return false
      paused = true
      state = 'paused'
      emit()
      return true
    },
    resume: () => {
      if (finished || state !== 'paused') return false
      paused = false
      state = 'running'
      emit()
      release?.()
      return true
    },
    steer: (text) => {
      if (finished || stopRequested || !isOpen(state)) return false
      unread.push(text)
      agent.steer({ role: 'user', content: text, timestamp: deps.now() })
      return true
    },
    restored: (shown, forModel) => {
      if (finished || stopRequested || !isOpen(state)) return false
      steps.push({ kind: 'restore', text: shown.slice(0, MAX_STEP_TEXT_CHARS) })
      notes.push(forModel)
      agent.steer({ role: 'user', content: forModel, timestamp: deps.now() })
      emit()
      return true
    },
    live: () => live,
    tokens: () => tokens
  }
}

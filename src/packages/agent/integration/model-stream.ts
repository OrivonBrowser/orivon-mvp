// The loop's way to the person's AI model: a stream function that answers each step with one `respond` call of `LLM_0_1` made through the handle
// `orivon.use` gave the page, so every step is a call of the page's own, under its grant and its budget. It turns the items of that call into the
// events the loop reads, and never throws: a failure ends the step with an error event that carries the code the browser gave.
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { Api, AssistantMessage, AssistantMessageEventStream, JsonObject, Model, ToolCall } from '@earendil-works/pi-ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { MODEL_CODE } from './answer.js'
import type { ModelHandle, ModelStream } from './answer.js'
import { MAX_ANSWER_CHARS, MAX_OUTPUT_TOKENS, MAX_STEP_THINKING_CHARS, isFailureEnd } from './bounds.js'
import type { FailureEnd } from './bounds.js'
import { MAX_CALLS_PER_STEP } from './budget.js'
import type { TokenUsage } from './budget.js'
import { requestFromTranscript } from './request.js'

const API = 'orivon-llm'
const PROVIDER = 'orivon'
const MAX_ID_CHARS = 64
const MAX_ARGUMENT_ERROR_CHARS = 200

/** The model the loop is given: it names the code, and the loop asks nothing else of it. */
export const AGENT_MODEL: Model<Api> = {
  id: MODEL_CODE,
  name: 'Your AI model',
  api: API,
  provider: PROVIDER,
  baseUrl: '',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 200_000,
  maxTokens: MAX_OUTPUT_TOKENS
}

export interface StreamDeps {
  readonly model: ModelHandle
  readonly conversationId: string
  /** The output tokens to ask for in the request about to be made. */
  readonly outputLimit: () => number
  /** Whether the model reads the pictures tools return; without it a result's picture is told in a line and not sent. */
  readonly images?: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const countOf = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

/** What `respond` reports of the tokens a call used. */
export interface Reported extends TokenUsage {
  readonly cachedInputTokens: number
  readonly reasoningTokens: number | undefined
}

/** The tokens a usage item or a final value reports, or undefined for anything else. */
export function usageOf (value: unknown): Reported | undefined {
  if (!isRecord(value) || !isRecord(value.usage)) return undefined
  const { inputTokens, outputTokens, cachedInputTokens, reasoningTokens } = value.usage
  if (typeof inputTokens !== 'number' && typeof outputTokens !== 'number') return undefined
  return { inputTokens: countOf(inputTokens), outputTokens: countOf(outputTokens), cachedInputTokens: countOf(cachedInputTokens), reasoningTokens: typeof reasoningTokens === 'number' ? countOf(reasoningTokens) : undefined }
}

/**
 * How the error that ended a call ended it, as a task keeps it (`FAILURE_ENDS`): the browser's code, `budget` for the `limit` whose `platformCode` is `BUDGET_REASON`
 * (the one value of it a page may rely on), and `unavailable` for anything else. The words of the error are never read.
 */
export function codeOf (error: unknown): FailureEnd {
  if (!isRecord(error)) return 'unavailable'
  const { code } = error
  if (code === 'limit' && error.platformCode === BUDGET_REASON) return BUDGET_REASON
  return isFailureEnd(code) && code !== BUDGET_REASON ? code : 'unavailable'
}

function argumentsOf (text: unknown): { readonly arguments: JsonObject, readonly error?: string } {
  if (typeof text !== 'string' || text.trim() === '') return { arguments: {} }
  try {
    const value: unknown = JSON.parse(text)
    if (isRecord(value) && !Array.isArray(value)) return { arguments: value as JsonObject }
  } catch { /* reported below */ }
  return { arguments: {}, error: `The arguments were not a JSON object: ${text.slice(0, MAX_ARGUMENT_ERROR_CHARS)}` }
}

const STOP: Readonly<Record<string, 'stop' | 'toolUse' | 'length'>> = { end: 'stop', tool: 'toolUse', length: 'length', refused: 'stop' }

function emptyMessage (model: Model<Api>): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'stop',
    timestamp: Date.now()
  }
}

/**
 * Reads `stream` into `message`, announcing each piece to `events`; says whether the answer ran past its cap and was cut. The reasoning items become thinking
 * content, a block for each run of them, in the order the items came. The step keeps the start of its reasoning up to `MAX_STEP_THINKING_CHARS` and ignores
 * the rest, since a long reasoning is no reason to end the step: only the words, which are the answer, are cut. A reasoning item with no text says the model
 * thought and did not share its words: the step gets one thinking block with no text for it, which `task.ts` reads as a thought that was not shared.
 */
async function read (stream: ModelStream, message: AssistantMessage, events: AssistantMessageEventStream): Promise<{ readonly cut: boolean, readonly last: Reported | undefined }> {
  let text: { index: number } | undefined
  let thought: { index: number } | undefined
  let chars = 0
  let thinking = 0
  let calls = 0
  let unshared = false
  let last: Reported | undefined
  const ids = new Set<string>()
  const closeText = (): void => {
    if (text === undefined) return
    const block = message.content[text.index]
    events.push({ type: 'text_end', contentIndex: text.index, content: block?.type === 'text' ? block.text : '', partial: message })
    text = undefined
  }
  const closeThinking = (): void => {
    if (thought === undefined) return
    const block = message.content[thought.index]
    events.push({ type: 'thinking_end', contentIndex: thought.index, content: block?.type === 'thinking' ? block.thinking : '', partial: message })
    thought = undefined
  }
  const markUnshared = (): void => {
    // Reasoning with words already in this step is the thought; one block with no text stands for the thought whose words were not shared, once for the step.
    if (unshared || thought !== undefined) return
    closeText()
    unshared = true
    message.content.push({ type: 'thinking', thinking: '' })
    const index = message.content.length - 1
    events.push({ type: 'thinking_start', contentIndex: index, partial: message })
    events.push({ type: 'thinking_end', contentIndex: index, content: '', partial: message })
  }
  for await (const item of stream) {
    if (!isRecord(item)) continue
    if (item.type === 'usage') { last = usageOf(item) ?? last; continue }
    if (item.type === 'reasoning' && typeof item.text === 'string') {
      if (item.text === '') { markUnshared(); continue }
      // Reasoning that is only blank before it begins starts nothing.
      const piece = item.text.slice(0, MAX_STEP_THINKING_CHARS - thinking)
      if (piece === '' || (thought === undefined && piece.trim() === '')) continue
      closeText()
      if (thought === undefined) {
        message.content.push({ type: 'thinking', thinking: '' })
        thought = { index: message.content.length - 1 }
        events.push({ type: 'thinking_start', contentIndex: thought.index, partial: message })
      }
      const block = message.content[thought.index]
      if (block?.type === 'thinking') block.thinking += piece
      thinking += piece.length
      events.push({ type: 'thinking_delta', contentIndex: thought.index, delta: piece, partial: message })
      continue
    }
    if (item.type === 'text' && typeof item.text === 'string') {
      const piece = item.text.slice(0, MAX_ANSWER_CHARS - chars)
      if (piece === '') continue
      closeThinking()
      if (text === undefined) {
        message.content.push({ type: 'text', text: '' })
        text = { index: message.content.length - 1 }
        events.push({ type: 'text_start', contentIndex: text.index, partial: message })
      }
      const block = message.content[text.index]
      if (block?.type === 'text') block.text += piece
      chars += piece.length
      events.push({ type: 'text_delta', contentIndex: text.index, delta: piece, partial: message })
      if (chars >= MAX_ANSWER_CHARS) { stream.cancel(); closeText(); return { cut: true, last } }
      continue
    }
    if (item.type === 'toolCall' && typeof item.name === 'string' && item.name !== '' && calls < MAX_CALLS_PER_STEP) {
      closeText()
      closeThinking()
      calls += 1
      const wanted = typeof item.id === 'string' && item.id !== '' ? item.id.slice(0, MAX_ID_CHARS - 4) : `call-${String(calls)}`
      const id = ids.has(wanted) ? `${wanted}-${String(calls)}` : wanted
      ids.add(id)
      const parsed = argumentsOf(item.arguments)
      const call: ToolCall = { type: 'toolCall', id, name: item.name, arguments: parsed.arguments, ...(parsed.error === undefined ? {} : { argumentsError: parsed.error }) }
      message.content.push(call)
      const index = message.content.length - 1
      events.push({ type: 'toolcall_start', contentIndex: index, partial: message })
      if (typeof item.arguments === 'string' && item.arguments !== '') events.push({ type: 'toolcall_delta', contentIndex: index, delta: item.arguments, partial: message })
      events.push({ type: 'toolcall_end', contentIndex: index, toolCall: call, partial: message })
    }
  }
  closeText()
  closeThinking()
  return { cut: false, last }
}

/** One step: the request, the stream, and exactly one closing event, whatever happens. */
async function step (events: AssistantMessageEventStream, model: Model<Api>, messages: Parameters<typeof requestFromTranscript>[0], deps: StreamDeps, signal: AbortSignal | undefined): Promise<void> {
  const message = emptyMessage(model)
  let usage: Reported | undefined
  let closed = false
  const aborted = (): boolean => signal?.aborted === true
  const close = (reason: 'stop' | 'toolUse' | 'length' | 'aborted' | 'error', code?: string, raw?: string): void => {
    if (closed) return
    closed = true
    if (usage !== undefined) {
      message.usage = { ...message.usage, input: usage.inputTokens, output: usage.outputTokens, cacheRead: usage.cachedInputTokens, ...(usage.reasoningTokens === undefined ? {} : { reasoning: usage.reasoningTokens }), totalTokens: usage.inputTokens + usage.outputTokens }
    }
    message.stopReason = reason
    if (raw !== undefined) message.rawStopReason = raw
    if (reason === 'aborted' || reason === 'error') {
      message.errorMessage = code ?? 'unavailable'
      events.push({ type: 'error', reason, error: message })
    } else {
      events.push({ type: 'done', reason, message })
    }
  }
  try {
    if (aborted()) { close('aborted', 'cancelled'); return }
    const stream = deps.model.respond(requestFromTranscript(messages, deps.conversationId, deps.outputLimit(), deps.images === true))
    const withdraw = (): void => { stream.cancel() }
    signal?.addEventListener('abort', withdraw, { once: true })
    events.push({ type: 'start', partial: message })
    try {
      const reading = await read(stream, message, events)
      usage = reading.last
      if (aborted()) { close('aborted', 'cancelled'); return }
      if (reading.cut) { close('length', undefined, 'length'); return }
      const final: unknown = await stream.result
      const reported = usageOf(final)
      usage = reported ?? usage
      const reason = isRecord(final) && typeof final.stopReason === 'string' ? final.stopReason : 'end'
      if (reason === 'cancelled') close('aborted', 'cancelled', reason)
      else close(STOP[reason] ?? 'stop', undefined, reason)
    } catch (error) {
      close(aborted() ? 'aborted' : 'error', aborted() ? 'cancelled' : codeOf(error))
    } finally {
      signal?.removeEventListener('abort', withdraw)
    }
  } catch (error) {
    close('error', codeOf(error))
  }
}

export function respondStreamFn (deps: StreamDeps): StreamFn {
  return (model, context, options) => {
    const events = createAssistantMessageEventStream()
    void step(events, model, context.messages, deps, options?.signal)
    return events
  }
}

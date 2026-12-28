// What the tests of the engine share: one call made the way a provider makes it, with the runner, the guarded `fetch`, the event mapping, the failure kind and
// the thinking kept between steps, against a server on a loopback port that speaks a service's wire format (test/integrations/model-server.ts).
import { createConversationKeys } from '../../../../standards/llm/conversation-key.js'
import { failureError } from '../../../../standards/llm/failure-words.js'
import type { EffortLevel, ModelFinal, ModelItem, ModelRequest } from '../../../../standards/llm/model-types.js'
import { capabilityProblem, requestProblem } from '../../../../standards/llm/request-rules.js'
import { llmError } from '../../../../standards/llm/errors.js'
import type { EngineConnection } from '../connection-kinds.js'
import { classifyFailure } from '../failure-kinds.js'
import { guardedFetch } from '../guarded-fetch.js'
import { createPiRunner } from '../pi-bridge.js'
import type { PiRunner } from '../pi-bridge.js'
import { PiStreamFailure, mapPiEvents } from '../stream-mapping.js'
import type { ThinkingStore } from '../thinking-store.js'

export const runnerForTests = (): PiRunner => createPiRunner({ planRequest: (body) => body })

export interface CallOptions {
  readonly runner?: PiRunner
  readonly signal?: AbortSignal
  readonly effort?: EffortLevel
  readonly thinking?: ThinkingStore
  readonly caller?: string
}

/** A provider's own part of one call, over `connection` and `key`: the items as they come and the final value. A failure is the `unavailable` error of its kind. */
export function engineCall (connection: EngineConnection, key: string, options: CallOptions = {}): (request: ModelRequest, more?: CallOptions) => AsyncGenerator<ModelItem, ModelFinal> {
  const runner = options.runner ?? runnerForTests()
  const keyOf = createConversationKeys()
  return async function * (request, more = {}) {
    const { signal = new AbortController().signal, effort, thinking, caller } = { ...options, ...more }
    const entry = connection.models.find((model) => model.id === (request.model ?? connection.models[0]?.id))
    if (entry === undefined) throw failureError('model-unavailable')
    const problem = requestProblem(request) ?? capabilityProblem(request, entry)
    if (problem !== undefined) throw llmError('invalid', problem)
    const asked = request.conversationId === undefined ? request : { ...request, conversationId: await keyOf(caller ?? 'unknown', request.conversationId) }
    const turns = thinking === undefined || caller === undefined || asked.conversationId === undefined ? undefined : await thinking.scope({ connection: connection.id, model: entry.id, conversation: asked.conversationId, key })
    const guard = guardedFetch(async (url, init) => await fetch(url, init), connection.baseUrl)
    const stop = new AbortController()
    const combined = AbortSignal.any([signal, stop.signal])
    try {
      const events = runner.stream({ connection, entry, apiKey: key, request: asked, fetch: guard.fetch, signal: combined, ...(effort === undefined ? {} : { effort }), ...(turns === undefined ? {} : { turns }) })
      return yield * mapPiEvents(events, combined)
    } catch (error) {
      if (signal.aborted) return { stopReason: 'cancelled', usage: { inputTokens: 0, outputTokens: 0 } }
      const evidence = guard.evidence()
      throw failureError(classifyFailure({
        ...(evidence ?? {}),
        message: `${error instanceof Error ? error.message : ''} ${evidence?.network ?? ''}`,
        ...(error instanceof PiStreamFailure && error.overflow ? { overflow: true } : {})
      }))
    } finally {
      stop.abort()
    }
  }
}

/** Reads a stream to its end: the items, the final value, and the error that ended it. */
export async function read (stream: unknown): Promise<{ items: ModelItem[], final?: ModelFinal, error?: { code?: string, platformCode?: string, message: string } }> {
  const iterator = (stream as AsyncIterable<ModelItem, ModelFinal>)[Symbol.asyncIterator]()
  const items: ModelItem[] = []
  try {
    for (;;) {
      const step = await iterator.next()
      if (step.done === true) return { items, final: step.value as ModelFinal }
      items.push(step.value)
    }
  } catch (error) {
    return { items, error: error as { code?: string, platformCode?: string, message: string } }
  }
}

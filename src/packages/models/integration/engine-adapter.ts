// The engine port over the package's engine: each call leaves by a `fetch` held to the connection's address, the service is given a key of the asker in place of the conversation id they wrote, the
// thinking a model signed is kept for the next call of that conversation, and a call that fails is a kind read from what the wire showed.
import { utf8 } from '../../../standards/llm/bytes.js'
import { createConversationKeys } from '../../../standards/llm/conversation-key.js'
import { FAILURE_WORDS, failureKindOf } from '../../../standards/llm/failure-words.js'
import { capabilityProblem, itemProblem, requestProblem } from '../../../standards/llm/request-rules.js'
import { KINDS, keyProblem } from '../engine/connection-kinds.js'
import { classifyFailure } from '../engine/failure-kinds.js'
import { guardedFetch } from '../engine/guarded-fetch.js'
import { buildIndex, canonicalIdOf, knownModels } from '../engine/known.js'
import type { CanonicalIndex } from '../engine/known.js'
import { listModels } from '../engine/model-lists.js'
import { createPiRunner } from '../engine/pi-bridge.js'
import { PiStreamFailure, mapPiEvents } from '../engine/stream-mapping.js'
import { createThinkingStore } from '../engine/thinking-store.js'
import { countedUsage } from '../engine/uncounted.js'
import type { EngineCall, EngineFailure, EngineFinal, EngineItem, EngineUsage, ModelEngine } from '../engine-port.js'

const NOTHING: EngineUsage = { inputTokens: 0, outputTokens: 0 }

/** The service answered and what it sent is no item of the code: its answer is refused, and nothing is wrong with the road to it. */
class UnfitItem extends PiStreamFailure {}

export function createEngine ({ planRequest, now }: { readonly planRequest: (body: unknown) => unknown, readonly now: () => number }): ModelEngine {
  const runner = createPiRunner({ planRequest })
  const thinking = createThinkingStore(now)
  const keyOf = createConversationKeys()
  const catalogue = knownModels(runner)
  let index: Promise<CanonicalIndex> | undefined

  async function * answer (call: EngineCall): AsyncGenerator<EngineItem, EngineFinal> {
    const { connection, model, apiKey, request, effort, caller, signal } = call
    const guard = guardedFetch(call.fetch, connection.baseUrl)
    let usage = NOTHING
    let mapped: AsyncGenerator<EngineItem, EngineFinal> | undefined
    let received = 0
    try {
      const asked = request.conversationId === undefined ? request : { ...request, conversationId: await keyOf(JSON.stringify([connection.id, caller ?? 'unknown']), request.conversationId) }
      // Thinking is kept under the asker's key and nothing else: a call with no asker named, or no conversation id, keeps none.
      const scope = caller === undefined || asked.conversationId === undefined ? undefined : await thinking.scope({ connection: connection.id, model: model.id, conversation: asked.conversationId, key: apiKey })
      mapped = mapPiEvents(runner.stream({ connection, entry: model, apiKey, request: asked, fetch: guard.fetch, signal, ...(effort === undefined ? {} : { effort }), ...(scope === undefined ? {} : { turns: scope }) }), signal)
      for (;;) {
        const step = await mapped.next()
        if (step.done === true) return step.value.stopReason === 'cancelled' ? step.value : { ...step.value, usage: countedUsage(step.value.usage, request, received) }
        if (itemProblem(step.value) !== undefined) throw new UnfitItem('the library sent an item the code does not have', usage)
        const item = step.value
        received += utf8(`${item.text ?? ''}${item.name ?? ''}${item.arguments ?? ''}`).byteLength
        yield item.type === 'usage' && item.usage !== undefined ? { ...item, usage: countedUsage(item.usage, request, received) } : item
      }
    } catch (error) {
      if (error instanceof PiStreamFailure) usage = error.usage
      if (signal.aborted) return { stopReason: 'cancelled', usage }
      const evidence = guard.evidence()
      const kind = failureKindOf(error) ?? (error instanceof UnfitItem ? 'rejected' : classifyFailure({
        ...(evidence ?? {}),
        message: `${error instanceof Error ? error.message : ''} ${evidence?.network ?? ''}`,
        ...(error instanceof PiStreamFailure && error.overflow ? { overflow: true } : {})
      }))
      // The words are the kind's own: what the service said goes no further than here.
      throw Object.assign(new Error(FAILURE_WORDS[kind]), { kind, usage, sent: guard.count() > 0 }) satisfies EngineFailure
    } finally {
      await mapped?.return({ stopReason: 'cancelled', usage }).catch(() => undefined)
    }
  }

  return {
    kinds: KINDS,
    failureWords: FAILURE_WORDS,
    keyProblem,
    requestProblem,
    capabilityProblem,
    list: async ({ kind, baseUrl, key, fetch, only }) => await listModels({ kind, baseUrl, key, guard: guardedFetch(fetch, baseUrl), catalogue: await runner.catalogue(kind), ...(only === undefined ? {} : { only }) }),
    effortLevels: async (kind) => await runner.effortLevels(kind),
    async knownOf (_kind, modelId) {
      index ??= catalogue().then(buildIndex).catch((error: unknown) => { index = undefined; throw error })
      const held = await index.catch(() => undefined)
      const id = held === undefined ? undefined : canonicalIdOf(held, modelId)
      const name = id === undefined ? undefined : held?.catalogue.get(id)?.name
      return id === undefined || name === undefined ? undefined : { id, name }
    },
    answer,
    thinkingHeld: (connectionId) => thinking.held(connectionId),
    forget (connectionId) {
      runner.forget(connectionId)
      thinking.forget(connectionId)
    }
  }
}

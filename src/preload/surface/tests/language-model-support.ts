// A browser stand-in for the core of `LanguageModel`: what `use.request`, `models()` and `respond` would answer, recorded.
import type { StreamSource } from '../main-world-code-stream.js'
import { createLanguageModelCore } from '../language-model-core.js'
import type { CoreEnv, PromptCount } from '../language-model-core.js'
import type { LanguageModelCore, Reply, TurnHandle, WireMessage, WireOptions } from '../language-model-wire.js'

export const SPEC = [{ code: 'LLM_0_1', functions: ['models', 'respond'], streams: ['respond'] }]
export const TEXT_ONLY: WireOptions = { inputs: ['text'], outputs: ['text'], tools: 0 }
export const WITH_IMAGES: WireOptions = { inputs: ['text', 'image'], outputs: ['text'], tools: 0 }
export const SMALL = { id: 'claude-small', name: 'Small', contextTokens: 400, outputTokens: 100, tools: true, images: false }
export const LARGE = { id: 'claude-large', name: 'Large', contextTokens: 100_000, outputTokens: 4_000, tools: true, images: true }

export const text = (value: string, role: 'user' | 'assistant' | 'system' = 'user'): WireMessage => ({ role, parts: [{ type: 'text', text: value }] })
export const image = (bytes = 10): WireMessage => ({ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(bytes) }] })
export const refusal = (code: string, message: string, platformCode?: string): Record<string, unknown> => ({ name: 'OrivonError', code, message, ...(platformCode === undefined ? {} : { platformCode }) })

export interface Script {
  /** The items a stream answers, in order, then the final value. A `Error`-like object is thrown by that read. */
  readonly items: readonly unknown[]
  readonly final?: unknown
}

export interface World {
  readonly core: LanguageModelCore
  held: boolean
  activated: boolean
  models: unknown
  /** What a `use.request` answers when it asks and the person allows. */
  allow: unknown
  requestError: unknown
  modelsError: unknown
  readonly requests: boolean[]
  modelsCalls: number
  readonly streams: Array<{ request: Record<string, unknown>, cancelled: boolean }>
  readonly counts: PromptCount[]
  /** The scripts the next streams answer; one per stream opened. */
  scripts: Script[]
}

export function world (overrides: Partial<Pick<World, 'held' | 'activated' | 'models'>> = {}): World {
  const state: World = {
    core: undefined as unknown as LanguageModelCore,
    held: false,
    activated: true,
    models: [LARGE],
    allow: SPEC,
    requestError: undefined,
    modelsError: undefined,
    requests: [],
    modelsCalls: 0,
    streams: [],
    counts: [],
    scripts: [],
    ...overrides
  }
  const env: CoreEnv = {
    request: async (ask) => {
      state.requests.push(ask)
      if (state.requestError !== undefined) throw state.requestError
      if (state.held) return SPEC
      return ask ? state.allow : [null]
    },
    call: async () => {
      state.modelsCalls += 1
      if (state.modelsError !== undefined) throw state.modelsError
      return state.models
    },
    stream: (request): StreamSource => {
      const record = { request, cancelled: false }
      state.streams.push(record)
      const script = state.scripts.shift() ?? { items: [{ type: 'text', text: 'Hello' }, { type: 'text', text: ', world' }] }
      const queue = [...script.items]
      return {
        next: async () => {
          if (record.cancelled) throw refusal('closed', 'the stream was cancelled')
          const item = queue.shift()
          if (item === undefined) return { done: true, value: script.final ?? { stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 } } }
          if (item instanceof Error) throw item
          if (typeof item === 'object' && item !== null && 'code' in item && 'message' in item) throw item
          return { done: false, value: item }
        },
        cancel: () => { record.cancelled = true }
      }
    },
    activated: () => state.activated,
    count: (event) => { state.counts.push(event) }
  }
  Object.assign(state, { core: createLanguageModelCore(env) })
  return state
}

/** Reads a turn to its end: the text pieces, then the final reply. */
export async function readTurn (turn: TurnHandle): Promise<{ pieces: string[], last: Reply<{ done: boolean, text: string, usage: number, overflowed: boolean }> }> {
  const pieces: string[] = []
  for (;;) {
    const reply = await turn.next()
    if (!reply.ok || reply.value.done) return { pieces, last: reply }
    pieces.push(reply.value.text)
  }
}

/** A session made and its id; throws when `create` refused. */
export async function session (w: World, initial: readonly WireMessage[] = [], options: WireOptions = TEXT_ONLY): Promise<number> {
  const made = await w.core.create(options, initial)
  if (!made.ok) throw new Error(`create refused: ${made.error.name}: ${made.error.message}`)
  return made.value.id
}

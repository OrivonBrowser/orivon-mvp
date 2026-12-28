// The one file that imports the model library. It builds a collection that holds the providers of this browser's connections and no others (the
// library's sign-in flows and the providers that borrow another program's client id are never registered; its catalogue is read for the limits of
// a model, never to make a provider), turns an `LLM_0_1` request into the library's conversation, and hands back the library's events for
// `stream-mapping.ts`. Every request the library makes goes through the `fetch` it is given; it reads no environment variable, no file and no
// stored credential of its own. The library is loaded when a connection is first asked, not when the page starts (`../README.md`).
import type { AssistantMessage, Context, ImageContent, Message, Model, MutableModels, TextContent, Tool, ToolCall, ToolResultMessage } from '@earendil-works/pi-ai'
import type { LibraryFetch } from './guarded-fetch.js'
import { base64 } from '../../../standards/llm/bytes.js'
import { DEFAULT_OUTPUT_TOKENS, EFFORT_LEVELS } from '../../../standards/llm/model-types.js'
import type { EffortLevel, ModelEntry, ModelMessage, ModelRequest } from '../../../standards/llm/model-types.js'
import { KINDS, PLAN_KIND, keyProblem } from './connection-kinds.js'
import type { ApiShape, ConnectionKind, EngineConnection } from './connection-kinds.js'
import type { Catalogue } from './model-lists.js'
import { finishedTurn, turnHash } from './replay-turns.js'
import type { PiEvent } from './stream-mapping.js'
import type { TurnScope } from './thinking-store.js'

/** What the service is told of the browser: its name alone, never the platform or a version of the library. */
const IDENTITY = { userAgent: { custom: 'Orivon' }, attribution: null } as const

/** No variable of the environment and no file is read for a credential: the key comes from the vault, per call. */
const NO_AMBIENT = { env: async () => await Promise.resolve(undefined), fileExists: async () => await Promise.resolve(false) }

/** The provider of an OpenAI-compatible service, whatever it runs (a hosted API, Ollama, llama.cpp, vLLM). */
const OPENAI_COMPATIBLE_COMPAT = { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false, supportsUsageInStreaming: true, maxTokensField: 'max_tokens' } as const

/** What the library is told of a model it asks for adaptive thinking: the model decides when and how much, and no effort or budget is sent. */
const ADAPTIVE_THINKING = { forceAdaptiveThinking: true } as const

/**
 * What a call to a model that thinks asks for: thinking, shown as a summary. These models send their reasoning with no text unless asked, and the
 * library's own default is not relied on.
 */
const SUMMARIZED_THINKING = { thinkingEnabled: true, thinkingDisplay: 'summarized' } as const

/** The service's mark for a request whose thinking blocks are bound to what came before them: a block whose prefix changed is dropped, not refused. */
const BINDING_BETA = 'thinking-binding-controls-2026-08-01'

/**
 * What a kind's service does not take of what the library sends by default. The plan's route takes no output limit, no long cache retention and no
 * developer role; the request body the runner is given for the plan removes what is left that it rejects.
 */
const COMPAT: Readonly<Partial<Record<ConnectionKind, object>>> = {
  xai: { supportsLongCacheRetention: false },
  [PLAN_KIND]: { supportsMaxOutputTokens: false, supportsLongCacheRetention: false, supportsDeveloperRole: false }
}

/**
 * What the library knows of the models of the services it has a catalogue for: their windows, output limits, whether they read pictures, and whether it
 * asks them to think adaptively (the model decides how much; there is no budget to give).
 */
interface CatalogueModel { readonly id: string, readonly name: string, readonly contextWindow: number, readonly maxTokens: number, readonly input: readonly string[], readonly thinkingLevelMap?: Readonly<Record<string, string | null>>, readonly compat?: { readonly forceAdaptiveThinking?: boolean, readonly supportsMidConvoEffort?: boolean } }
const CATALOGUES: Readonly<Partial<Record<ConnectionKind, () => Promise<Readonly<Record<string, unknown>>>>>> = {
  openai: async () => (await import('@earendil-works/pi-ai/providers/openai.models')).OPENAI_MODELS,
  anthropic: async () => (await import('@earendil-works/pi-ai/providers/anthropic.models')).ANTHROPIC_MODELS,
  xai: async () => (await import('@earendil-works/pi-ai/providers/xai.models')).XAI_MODELS,
  gemini: async () => (await import('@earendil-works/pi-ai/providers/google.models')).GOOGLE_MODELS
}
const catalogues = new Map<ConnectionKind, Catalogue>()
const adaptives = new Map<ConnectionKind, ReadonlySet<string>>()
const efforts = new Map<ConnectionKind, ReadonlyMap<string, readonly EffortLevel[]>>()
const replays = new Map<ConnectionKind, ReadonlySet<string>>()

/**
 * The efforts the service takes of a model that thinks adaptively: `low`, `medium`, `high` and `max` of every one, and `xhigh` only where the library's catalogue
 * maps it natively (the service refuses a level a model does not have). Provisional: the catalogue is the only statement of it this build reads.
 */
const effortsOf = (model: CatalogueModel): readonly EffortLevel[] => EFFORT_LEVELS.filter((level) => level !== 'xhigh' || model.thinkingLevelMap?.['xhigh'] === 'xhigh')

/** The library's catalogue of a kind's models, which all call tools; empty for a kind it has none for. Read the first time a kind is asked for. */
async function catalogueOf (kind: ConnectionKind): Promise<Catalogue> {
  const held = catalogues.get(kind)
  if (held !== undefined) return held
  const models = Object.values(await (CATALOGUES[kind]?.() ?? Promise.resolve({}))) as CatalogueModel[]
  const made: Catalogue = new Map(models.map((model) => [model.id, { name: model.name, contextTokens: model.contextWindow, outputTokens: model.maxTokens, tools: true, images: model.input.includes('image') }]))
  catalogues.set(kind, made)
  const messages = KINDS[kind].api === 'anthropic-messages'
  const thinking = messages ? models.filter((model) => model.compat?.forceAdaptiveThinking === true) : []
  adaptives.set(kind, new Set(thinking.map((model) => model.id)))
  efforts.set(kind, new Map(thinking.map((model) => [model.id, effortsOf(model)])))
  replays.set(kind, new Set(messages ? models.filter((model) => model.compat?.forceAdaptiveThinking === true && model.compat.supportsMidConvoEffort === true).map((model) => model.id) : []))
  return made
}

/**
 * The ids of a kind's models that the library's catalogue marks as thinking adaptively. A model it does not name, one it names without that mark (those
 * take thinking only as a budget of tokens, which is never sent) and every kind not spoken through the Messages adapter are not among them.
 */
export async function adaptiveModels (kind: ConnectionKind): Promise<ReadonlySet<string>> {
  await catalogueOf(kind)
  return adaptives.get(kind) ?? new Set()
}

/**
 * For each of a kind's models that think adaptively, the efforts it takes (`effortsOf`). A model the library's catalogue does not name as one, and every kind not spoken
 * through the Messages adapter, takes no choice of effort in this build.
 */
export async function effortLevelsOf (kind: ConnectionKind): Promise<ReadonlyMap<string, readonly EffortLevel[]>> {
  await catalogueOf(kind)
  return efforts.get(kind) ?? new Map()
}

/**
 * The ids of a kind's models whose signed thinking may be given back in a later call: the models the library's catalogue marks as thinking adaptively that it
 * also marks `supportsMidConvoEffort`, which is the mark of the models that take the service's binding controls (it sends their beta for them). The mark
 * itself is never given to the model the library is asked about (`modelOf`). A model not named, or named without both, is not among them.
 */
export async function replayModels (kind: ConnectionKind): Promise<ReadonlySet<string>> {
  await catalogueOf(kind)
  return replays.get(kind) ?? new Set()
}

export interface PiCall {
  readonly connection: EngineConnection
  readonly entry: ModelEntry
  readonly apiKey: string
  readonly request: ModelRequest
  /** The effort the model is asked to work at; only a level `effortLevelsOf` lists for the model, and only a model that thinks adaptively is given one. Absent: the model's own default applies. */
  readonly effort?: EffortLevel
  readonly fetch: LibraryFetch
  readonly signal: AbortSignal
  /** The turns kept of this call's conversation, when the provider knows whose it is. Absent: nothing is given back and nothing is kept. */
  readonly turns?: TurnScope
}

export interface PiRunner {
  /** The library's events for one call. Never throws: a failure is an `error` event. */
  stream (call: PiCall): AsyncIterable<PiEvent>
  /** Forgets the provider of a connection that was removed. */
  forget (connectionId: string): void
  /** The ids of the providers held now. */
  providers (): readonly string[]
  /** The library's catalogue of the kind's models, for the limits a service does not state. */
  catalogue (kind: ConnectionKind): Promise<Catalogue>
  /** The efforts each of the kind's models takes (`effortLevelsOf`). */
  effortLevels (kind: ConnectionKind): Promise<ReadonlyMap<string, readonly EffortLevel[]>>
}

/**
 * The model as the library takes it. One that thinks adaptively gets `reasoning` and the library's mark for it and nothing else the catalogue says of
 * it (its other marks would add per-message effort and binding controls to the request).
 */
export const modelOf = (connection: EngineConnection, entry: ModelEntry, thinks = false): Model<ApiShape> => {
  const api = KINDS[connection.kind].api
  const compat = api === 'openai-completions' ? OPENAI_COMPATIBLE_COMPAT : { ...COMPAT[connection.kind], ...(thinks ? ADAPTIVE_THINKING : {}) }
  return {
    id: entry.id,
    name: entry.name,
    api,
    provider: connection.id,
    baseUrl: connection.baseUrl,
    reasoning: thinks,
    input: entry.images ? ['text', 'image'] : ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: entry.contextTokens,
    maxTokens: entry.outputTokens,
    ...(Object.keys(compat).length === 0 ? {} : { compat })
  } as unknown as Model<ApiShape>
}

const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } as const

function userContent (message: ModelMessage): Array<TextContent | ImageContent> {
  const content: Array<TextContent | ImageContent> = []
  for (const part of message.parts) {
    if (part.type === 'text') content.push({ type: 'text', text: part.text ?? '' })
    else if (part.type === 'image') content.push({ type: 'image', data: base64(part.data ?? new Uint8Array()), mimeType: part.mediaType ?? 'image/png' })
  }
  return content
}

function parsedArguments (text: string | undefined): ToolCall['arguments'] {
  try {
    const parsed: unknown = JSON.parse(text ?? '{}')
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as ToolCall['arguments'] : {}
  } catch {
    return {}
  }
}

/**
 * What the earlier turns of a conversation are said to have been made by. `LLM_0_1` carries no signature, reasoning or item id of any model, so every
 * earlier turn is another model's to the library unless it was kept (`Replay`): it keeps the text and the calls and gives the calls the ids the service takes.
 */
const HISTORY = { api: 'orivon-history', provider: 'orivon-history', model: 'history' } as const

/** What gives a model its own earlier turns back: the turns kept of the conversation, and the names the library knows the model by. */
export interface Replay {
  readonly turns: TurnScope
  readonly own: { readonly api: ApiShape, readonly provider: string, readonly model: string }
}

/**
 * The conversation of a request in the library's terms. The names of the calls a tool message answers are found among the calls before it. An earlier turn
 * that `replay` holds, found by the hash of its words and calls, is the model's own message with the blocks it sent, thinking included; every other turn is history.
 */
export async function conversationOf (request: ModelRequest, replay?: Replay): Promise<Context> {
  const names = new Map<string, string>()
  const asMessage = async (message: ModelMessage): Promise<Message> => {
    if (message.role === 'user') return { role: 'user', content: userContent(message), timestamp: 0 }
    if (message.role === 'tool') {
      const answer: ToolResultMessage = { role: 'toolResult', toolCallId: message.toolCallId ?? '', toolName: names.get(message.toolCallId ?? '') ?? 'tool', content: userContent(message) as ToolResultMessage['content'], isError: false, timestamp: 0 }
      return answer
    }
    const content = message.parts.flatMap((part): Array<{ type: 'text', text: string } | ToolCall> => {
      if (part.type === 'text') return [{ type: 'text', text: part.text ?? '' }]
      if (part.type !== 'toolCall') return []
      names.set(part.id ?? '', part.name ?? '')
      return [{ type: 'toolCall', id: part.id ?? '', name: part.name ?? '', arguments: parsedArguments(part.arguments) }]
    })
    const calls = content.filter((block): block is ToolCall => block.type === 'toolCall')
    const stopReason = calls.length > 0 ? 'toolUse' : 'stop'
    const kept = replay?.turns.find(await turnHash(content.flatMap((block) => block.type === 'text' ? [block.text] : []), calls))
    if (replay !== undefined && kept !== undefined) return { role: 'assistant', content: [...kept] as AssistantMessage['content'], ...replay.own, usage: ZERO_USAGE, stopReason, timestamp: 0 }
    return { role: 'assistant', content, ...HISTORY, usage: ZERO_USAGE, stopReason, timestamp: 0 }
  }
  // In order: a tool message names the call an earlier message made.
  const messages: Message[] = []
  for (const message of request.input) messages.push(await asMessage(message))
  const tools: Tool[] = (request.tools ?? []).map((tool) => ({ name: tool.name, description: tool.description, parameters: parsedArguments(tool.parameters) }))
  return { ...(request.instructions === undefined ? {} : { systemPrompt: request.instructions }), messages, ...(tools.length === 0 ? {} : { tools }) }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The request body when thinking blocks are given back: the service is told that a block whose prefix no longer matches (the caller cut or edited the
 * history before it) is dropped, not refused, and the beta that allows it is added to the library's own list. This is not the library's `headers` option, because
 * a header it is given for `anthropic-beta` replaces the library's whole list of betas.
 */
function bindThinking (body: unknown): unknown {
  if (!isRecord(body) || !isRecord(body['thinking'])) return body
  const betas = Array.isArray(body['betas']) ? body['betas'] as unknown[] : []
  return { ...body, betas: [...new Set([...betas, BINDING_BETA])], thinking: { ...body['thinking'], block_binding: { prefix_mismatch_behavior: 'drop_block' } } }
}

type Adapter = typeof import('@earendil-works/pi-ai/api/openai-completions.lazy').openAICompletionsApi

interface Library {
  readonly pi: typeof import('@earendil-works/pi-ai')
  readonly models: MutableModels
  readonly adapters: Readonly<Record<ApiShape, Adapter>>
}

/** `planRequest` is the last word on what leaves for the ChatGPT plan's route: it takes the request body the library built and returns the one that is sent. */
export function createPiRunner ({ planRequest }: { readonly planRequest: (body: unknown) => unknown }): PiRunner {
  /** Made the first time a connection is asked: nothing of the library is set up before then. A failed load is tried again at the next call. */
  let library: Promise<Library> | undefined
  const known = new Set<string>()

  async function loaded (): Promise<Library> {
    library ??= (async (): Promise<Library> => {
      const [pi, completions, responses, messages] = await Promise.all([
        import('@earendil-works/pi-ai'),
        import('@earendil-works/pi-ai/api/openai-completions.lazy'),
        import('@earendil-works/pi-ai/api/openai-responses.lazy'),
        import('@earendil-works/pi-ai/api/anthropic-messages.lazy')
      ])
      const adapters = { 'openai-completions': completions.openAICompletionsApi, 'openai-responses': responses.openAIResponsesApi, 'anthropic-messages': messages.anthropicMessagesApi }
      return { pi, adapters, models: pi.createModels({ credentials: new pi.InMemoryCredentialStore(), authContext: NO_AMBIENT, identity: IDENTITY }) }
    })().catch((error: unknown) => {
      library = undefined
      throw error
    })
    return await library
  }

  /** One provider for each connection, made when it is first called and kept while the connection stands and lists the same models. */
  function providerFor ({ pi, models, adapters }: Library, connection: EngineConnection, thinking: ReadonlySet<string>): void {
    const existing = models.getProvider(connection.id)
    const listed = connection.models.map((entry) => entry.id).join('\n')
    if (existing?.baseUrl === connection.baseUrl && existing.getModels().map((model) => model.id).join('\n') === listed) return
    models.setProvider(pi.createProvider({
      id: connection.id,
      name: connection.name,
      baseUrl: connection.baseUrl,
      auth: { apiKey: { name: connection.name, resolve: async ({ credential }) => await Promise.resolve(credential?.key === undefined ? undefined : { auth: { apiKey: credential.key } }) } },
      models: connection.models.map((entry) => modelOf(connection, entry, thinking.has(entry.id))),
      api: adapters[KINDS[connection.kind].api]()
    }))
    known.add(connection.id)
  }

  return {
    catalogue: catalogueOf,
    effortLevels: effortLevelsOf,
    stream: (call) => (async function * () {
      const refused = keyProblem(call.connection.kind, call.apiKey)
      if (refused !== undefined) {
        yield { type: 'error', reason: 'error', error: { stopReason: 'error', errorMessage: `unauthorized: ${refused}`, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } }
        return
      }
      const lib = await loaded()
      const thinking = await adaptiveModels(call.connection.kind)
      providerFor(lib, call.connection, thinking)
      const model = modelOf(call.connection, call.entry, thinking.has(call.entry.id))
      const maxTokens = Math.min(call.request.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS, call.entry.outputTokens)
      const turns = (await replayModels(call.connection.kind)).has(call.entry.id) ? call.turns : undefined
      const conversation = await conversationOf(call.request, turns === undefined ? undefined : { turns, own: { api: KINDS[call.connection.kind].api, provider: model.provider, model: model.id } })
      const gives = conversation.messages.some((message) => message.role === 'assistant' && message.provider === model.provider)
      const events = lib.models.stream(model, conversation, {
        apiKey: call.apiKey,
        fetch: call.fetch,
        signal: call.signal,
        maxRetries: 0,
        maxTokens,
        ...(model.reasoning ? SUMMARIZED_THINKING : {}),
        // The model's compat names no `supportsMidConvoEffort`, so the library sends this as the request's `output_config` alone: no per-message effort and no binding controls.
        ...(model.reasoning && call.effort !== undefined ? { effort: call.effort } : {}),
        ...(call.connection.kind === PLAN_KIND ? { onPayload: planRequest } : gives ? { onPayload: bindThinking } : {}),
        ...(call.request.conversationId === undefined || !KINDS[call.connection.kind].cacheHint ? {} : { sessionId: call.request.conversationId })
      })
      for await (const event of events) {
        // Only a call that finished: a stream that was cancelled or failed ends in an `error` event and keeps nothing.
        if (turns !== undefined && event.type === 'done' && (event.message?.stopReason === 'stop' || event.message?.stopReason === 'toolUse')) {
          // Kept before the last item is given: a caller that stops there would otherwise lose the turn.
          const turn = await finishedTurn(event.message.content ?? [])
          if (turn !== undefined) turns.keep(turn)
        }
        yield event.type === 'error' ? { ...event, overflow: lib.pi.isContextOverflow(event.error, call.entry.contextTokens) } : event
      }
    })(),
    forget: (connectionId) => {
      known.delete(connectionId)
      void library?.then(({ models }) => { models.deleteProvider(connectionId) }, () => undefined)
    },
    providers: () => [...known]
  }
}

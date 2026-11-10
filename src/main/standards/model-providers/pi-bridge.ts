// The one file that imports the model library. It builds a collection that holds the providers of this browser's connections and no others (the
// library's sign-in flows and the providers that borrow another program's client id are never registered; its catalogue is read for the limits of
// a model, never to make a provider), turns an `LLM_0_1` request into the library's conversation, and hands back the library's events for
// `stream-mapping.ts`. Every request the library makes goes through the `fetch` it is given; it reads no environment variable, no file and no
// stored credential of its own. The library is loaded when a connection is first asked, not when the browser starts (README.md's Design notes).
import type { Context, ImageContent, Message, Model, MutableModels, TextContent, Tool, ToolCall, ToolResultMessage } from '@earendil-works/pi-ai'
import type { LibraryFetch } from './guarded-fetch.js'
import type { ModelConnection } from './connection.js'
import { KINDS, keyProblem } from './connection-kinds.js'
import type { ApiShape, ConnectionKind } from './connection-kinds.js'
import type { Catalogue } from './model-lists.js'
import { DEFAULT_OUTPUT_TOKENS } from './model-types.js'
import type { ModelEntry, ModelMessage, ModelRequest } from './model-types.js'
import { PLAN_KIND } from './plan-connection.js'
import { planRequestBody } from './plan-request.js'
import type { PiEvent } from './stream-mapping.js'

/** What the service is told of the browser: its name alone, never the platform or a version of the library. */
const IDENTITY = { userAgent: { custom: 'Orivon' }, attribution: null } as const

/** No variable of the environment and no file is read for a credential: the key comes from the vault, per call. */
const NO_AMBIENT = { env: async () => await Promise.resolve(undefined), fileExists: async () => await Promise.resolve(false) }

/** The provider of an OpenAI-compatible service, whatever it runs (a hosted API, Ollama, llama.cpp, vLLM). */
const OPENAI_COMPATIBLE_COMPAT = { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false, supportsUsageInStreaming: true, maxTokensField: 'max_tokens' } as const

/**
 * What a kind's service does not take of what the library sends by default. The plan's route takes no output limit, no long cache retention and no
 * developer role; `plan-request.ts` removes what is left that it rejects.
 */
const COMPAT: Readonly<Partial<Record<ConnectionKind, object>>> = {
  xai: { supportsLongCacheRetention: false },
  [PLAN_KIND]: { supportsMaxOutputTokens: false, supportsLongCacheRetention: false, supportsDeveloperRole: false }
}

/** What the library knows of the models of the services it has a catalogue for: their windows, output limits and whether they read pictures. */
interface CatalogueModel { readonly id: string, readonly name: string, readonly contextWindow: number, readonly maxTokens: number, readonly input: readonly string[] }
const CATALOGUES: Readonly<Partial<Record<ConnectionKind, () => Promise<Readonly<Record<string, unknown>>>>>> = {
  openai: async () => (await import('@earendil-works/pi-ai/providers/openai.models')).OPENAI_MODELS,
  anthropic: async () => (await import('@earendil-works/pi-ai/providers/anthropic.models')).ANTHROPIC_MODELS,
  xai: async () => (await import('@earendil-works/pi-ai/providers/xai.models')).XAI_MODELS,
  gemini: async () => (await import('@earendil-works/pi-ai/providers/google.models')).GOOGLE_MODELS
}
const catalogues = new Map<ConnectionKind, Catalogue>()

/** The library's catalogue of a kind's models, which all call tools; empty for a kind it has none for. Read the first time a kind is asked for. */
async function catalogueOf (kind: ConnectionKind): Promise<Catalogue> {
  const held = catalogues.get(kind)
  if (held !== undefined) return held
  const models = Object.values(await (CATALOGUES[kind]?.() ?? Promise.resolve({}))) as CatalogueModel[]
  const made: Catalogue = new Map(models.map((model) => [model.id, { name: model.name, contextTokens: model.contextWindow, outputTokens: model.maxTokens, tools: true, images: model.input.includes('image') }]))
  catalogues.set(kind, made)
  return made
}

export interface PiCall {
  readonly connection: ModelConnection
  readonly entry: ModelEntry
  readonly apiKey: string
  readonly request: ModelRequest
  readonly fetch: LibraryFetch
  readonly signal: AbortSignal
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
}

const modelOf = (connection: ModelConnection, entry: ModelEntry): Model<ApiShape> => {
  const api = KINDS[connection.kind].api
  return {
    id: entry.id,
    name: entry.name,
    api,
    provider: connection.id,
    baseUrl: connection.baseUrl,
    reasoning: false,
    input: entry.images ? ['text', 'image'] : ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: entry.contextTokens,
    maxTokens: entry.outputTokens,
    ...(api === 'openai-completions' ? { compat: OPENAI_COMPATIBLE_COMPAT } : COMPAT[connection.kind] === undefined ? {} : { compat: COMPAT[connection.kind] })
  } as unknown as Model<ApiShape>
}

const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } as const

function userContent (message: ModelMessage): Array<TextContent | ImageContent> {
  const content: Array<TextContent | ImageContent> = []
  for (const part of message.parts) {
    if (part.type === 'text') content.push({ type: 'text', text: part.text ?? '' })
    else if (part.type === 'image') content.push({ type: 'image', data: Buffer.from(part.data ?? new Uint8Array()).toString('base64'), mimeType: part.mediaType ?? 'image/png' })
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
 * earlier turn is another model's to the library: it keeps the text and the calls and gives the calls the ids the service takes.
 */
const HISTORY = { api: 'orivon-history', provider: 'orivon-history', model: 'history' } as const

/** The conversation of a request in the library's terms. The names of the calls a tool message answers are found among the calls before it. */
export function conversationOf (request: ModelRequest): Context {
  const names = new Map<string, string>()
  const messages: Message[] = request.input.map((message): Message => {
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
    const calls = content.some((block) => block.type === 'toolCall')
    return { role: 'assistant', content, ...HISTORY, usage: ZERO_USAGE, stopReason: calls ? 'toolUse' : 'stop', timestamp: 0 }
  })
  const tools: Tool[] = (request.tools ?? []).map((tool) => ({ name: tool.name, description: tool.description, parameters: parsedArguments(tool.parameters) }))
  return { ...(request.instructions === undefined ? {} : { systemPrompt: request.instructions }), messages, ...(tools.length === 0 ? {} : { tools }) }
}

type Adapter = typeof import('@earendil-works/pi-ai/api/openai-completions.lazy').openAICompletionsApi

interface Library {
  readonly pi: typeof import('@earendil-works/pi-ai')
  readonly models: MutableModels
  readonly adapters: Readonly<Record<ApiShape, Adapter>>
}

export function createPiRunner (): PiRunner {
  /** Made the first time a connection is asked: the library is not read from disk, let alone parsed, before then. A failed load is tried again at the next call. */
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
  function providerFor ({ pi, models, adapters }: Library, connection: ModelConnection): void {
    const existing = models.getProvider(connection.id)
    const listed = connection.models.map((entry) => entry.id).join('\n')
    if (existing?.baseUrl === connection.baseUrl && existing.getModels().map((model) => model.id).join('\n') === listed) return
    models.setProvider(pi.createProvider({
      id: connection.id,
      name: connection.name,
      baseUrl: connection.baseUrl,
      auth: { apiKey: { name: connection.name, resolve: async ({ credential }) => await Promise.resolve(credential?.key === undefined ? undefined : { auth: { apiKey: credential.key } }) } },
      models: connection.models.map((entry) => modelOf(connection, entry)),
      api: adapters[KINDS[connection.kind].api]()
    }))
    known.add(connection.id)
  }

  return {
    catalogue: catalogueOf,
    stream: (call) => (async function * () {
      const refused = keyProblem(call.connection.kind, call.apiKey)
      if (refused !== undefined) {
        yield { type: 'error', reason: 'error', error: { stopReason: 'error', errorMessage: `unauthorized: ${refused}`, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } }
        return
      }
      const lib = await loaded()
      providerFor(lib, call.connection)
      const model = modelOf(call.connection, call.entry)
      const maxTokens = Math.min(call.request.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS, call.entry.outputTokens)
      const events = lib.models.stream(model, conversationOf(call.request), {
        apiKey: call.apiKey,
        fetch: call.fetch,
        signal: call.signal,
        maxRetries: 0,
        maxTokens,
        ...(call.connection.kind === PLAN_KIND ? { onPayload: planRequestBody } : {}),
        ...(call.request.conversationId === undefined || !KINDS[call.connection.kind].cacheHint ? {} : { sessionId: call.request.conversationId })
      })
      for await (const event of events) {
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

// The one file that imports the model library. It builds a collection that holds the providers of this browser's connections and no others (the
// library's own catalogue, its sign-in flows and the providers that borrow another program's client id are never registered), turns an
// `LLM_0_1` request into the library's conversation, and hands back the library's events for `stream-mapping.ts`. Every request the library makes
// goes through the `fetch` it is given; it reads no environment variable, no file and no stored credential of its own. The library is loaded when
// a connection is first asked, not when the browser starts (README.md's Design notes).
import type { Context, ImageContent, Message, Model, MutableModels, TextContent, Tool, ToolCall, ToolResultMessage } from '@earendil-works/pi-ai'
import type { LibraryFetch } from './guarded-fetch.js'
import type { ModelConnection } from './connection.js'
import type { ModelEntry, ModelMessage, ModelRequest } from './model-types.js'
import type { PiEvent } from './stream-mapping.js'

/** What the service is told of the browser: its name alone, never the platform or a version of the library. */
const IDENTITY = { userAgent: { custom: 'Orivon' }, attribution: null } as const

/** No variable of the environment and no file is read for a credential: the key comes from the vault, per call. */
const NO_AMBIENT = { env: async () => await Promise.resolve(undefined), fileExists: async () => await Promise.resolve(false) }

/** The provider of an OpenAI-compatible service, whatever it runs (a hosted API, Ollama, llama.cpp, vLLM). */
const OPENAI_COMPATIBLE_COMPAT = { supportsStore: false, supportsDeveloperRole: false, supportsReasoningEffort: false, supportsUsageInStreaming: true, maxTokensField: 'max_tokens' } as const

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
}

const modelOf = (connection: ModelConnection, entry: ModelEntry): Model<'openai-completions'> =>
  ({
    id: entry.id,
    name: entry.name,
    api: 'openai-completions',
    provider: connection.id,
    baseUrl: connection.baseUrl,
    reasoning: false,
    input: entry.images ? ['text', 'image'] : ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: entry.contextTokens,
    maxTokens: entry.outputTokens,
    compat: OPENAI_COMPATIBLE_COMPAT
  }) as unknown as Model<'openai-completions'>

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

/** The conversation of a request in the library's terms. The names of the calls a tool message answers are found among the calls before it. */
export function conversationOf (request: ModelRequest, model: Model<'openai-completions'>): Context {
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
    return { role: 'assistant', content, api: model.api, provider: model.provider, model: model.id, usage: ZERO_USAGE, stopReason: calls ? 'toolUse' : 'stop', timestamp: 0 }
  })
  const tools: Tool[] = (request.tools ?? []).map((tool) => ({ name: tool.name, description: tool.description, parameters: parsedArguments(tool.parameters) }))
  return { ...(request.instructions === undefined ? {} : { systemPrompt: request.instructions }), messages, ...(tools.length === 0 ? {} : { tools }) }
}

interface Library {
  readonly pi: typeof import('@earendil-works/pi-ai')
  readonly models: MutableModels
  readonly openAICompletionsApi: typeof import('@earendil-works/pi-ai/api/openai-completions.lazy').openAICompletionsApi
}

export function createPiRunner (): PiRunner {
  /** Made the first time a connection is asked: the library is not read from disk, let alone parsed, before then. A failed load is tried again at the next call. */
  let library: Promise<Library> | undefined
  const known = new Set<string>()

  async function loaded (): Promise<Library> {
    library ??= (async (): Promise<Library> => {
      const pi = await import('@earendil-works/pi-ai')
      const { openAICompletionsApi } = await import('@earendil-works/pi-ai/api/openai-completions.lazy')
      return { pi, openAICompletionsApi, models: pi.createModels({ credentials: new pi.InMemoryCredentialStore(), authContext: NO_AMBIENT, identity: IDENTITY }) }
    })().catch((error: unknown) => {
      library = undefined
      throw error
    })
    return await library
  }

  /** One provider for each connection, made when it is first called and kept while the connection stands. */
  function providerFor ({ pi, models, openAICompletionsApi }: Library, connection: ModelConnection): void {
    const existing = models.getProvider(connection.id)
    if (existing?.baseUrl === connection.baseUrl && existing.getModels().length === connection.models.length) return
    models.setProvider(pi.createProvider({
      id: connection.id,
      name: connection.name,
      baseUrl: connection.baseUrl,
      auth: { apiKey: { name: connection.name, resolve: async ({ credential }) => await Promise.resolve(credential?.key === undefined ? undefined : { auth: { apiKey: credential.key } }) } },
      models: connection.models.map((entry) => modelOf(connection, entry)),
      api: openAICompletionsApi()
    }))
    known.add(connection.id)
  }

  return {
    stream: (call) => (async function * () {
      const lib = await loaded()
      providerFor(lib, call.connection)
      const model = modelOf(call.connection, call.entry)
      const maxTokens = Math.min(call.request.maxOutputTokens ?? call.entry.outputTokens, call.entry.outputTokens)
      const events = lib.models.stream(model, conversationOf(call.request, model), {
        apiKey: call.apiKey,
        fetch: call.fetch,
        signal: call.signal,
        maxRetries: 0,
        maxTokens,
        ...(call.request.conversationId === undefined ? {} : { sessionId: call.request.conversationId })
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

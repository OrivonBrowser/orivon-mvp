// A server that speaks a language-model service's wire format on a loopback port, for the specs and unit tests of the model providers: the OpenAI
// chat-completions stream by default, and with `flavor` the format of OpenAI's Responses, Anthropic's Messages, Gemini's OpenAI-compatible endpoint
// and native model list, xAI, OpenRouter and Ollama, each with its own model list and its own way of sending a key. It streams text, a tool call and
// usage (and, in Anthropic's format, a block of signed, summarized thinking before the text, a tool call or a text that never ends), and fails in each way a
// provider can fail, one plan per request (the queue, or `text` once it is empty). It records what each request carried and which sockets the client closed
// before the answer was over.
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'

export type Flavor = 'openai-compatible' | 'openai' | 'anthropic' | 'gemini' | 'xai' | 'openrouter' | 'ollama'

/** The model each flavor lists that answers a conversation. */
export const FLAVOR_MODEL: Readonly<Record<Flavor, string>> = {
  'openai-compatible': 'fixture-small',
  openai: 'gpt-4o',
  anthropic: 'claude-sonnet-4-5',
  gemini: 'gemini-2.5-flash',
  xai: 'grok-4.3',
  openrouter: 'vendor/tools-model',
  ollama: 'llama3.2:latest'
}

export type Plan = 'text' | 'thinking' | 'thinking-tool' | 'thinking-hang' | 'thinking-withheld' | 'thinking-redacted' | 'tool' | 'hang' | 'drop' | 'plan-limit' | 'workplace-limit' | 'quota' | 'rate-limit' | 'auth' | 'too-large' | 'model-missing' | 'server-error' | 'stream-error' | 'refusal' | 'redirect'

export interface RecordedRequest {
  readonly method: string
  readonly path: string
  /** The `authorization` header as sent. */
  readonly authorization: string | undefined
  readonly model: string | undefined
  readonly messages: number
  readonly tools: readonly string[]
  readonly stream: boolean
  /** The text of the last message, to tell requests apart. */
  readonly last: string
  /** Every header as sent, names in lower case. */
  readonly headers: Readonly<Record<string, string | undefined>>
  /** The body as sent. */
  readonly body: string
}

export interface ModelServer {
  /** The address a connection is made to: `http://127.0.0.1:<port>/v1`. */
  readonly baseUrl: string
  readonly port: number
  readonly requests: RecordedRequest[]
  /** The plans the next requests follow, in order; after them a request is answered with `text`. */
  queue: (...plans: Plan[]) => void
  /** How many response sockets the client closed before the server finished writing. */
  closedEarly: () => number
  /** Waits until at least `count` responses ended early. */
  waitClosed: (count: number, timeoutMs?: number) => Promise<void>
  close: () => Promise<void>
}

const ERRORS: Readonly<Record<string, { status: number, error: Record<string, unknown> }>> = {
  'plan-limit': { status: 429, error: { message: 'You have reached the usage limit of your plan.', type: 'usage_limit_reached', code: 'subscription_sharing_usage_limit_exceeded' } },
  'workplace-limit': { status: 429, error: { message: 'Your workplace plan limit is spent.', type: 'usage_limit_reached', code: 'subscription_sharing_workplace_individual_usage_limit_exceeded' } },
  quota: { status: 429, error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } },
  'rate-limit': { status: 429, error: { message: 'Rate limit reached for requests.', type: 'requests', code: 'rate_limit_exceeded' } },
  auth: { status: 401, error: { message: 'Incorrect API key provided.', type: 'invalid_request_error', code: 'invalid_api_key' } },
  'too-large': { status: 400, error: { message: "This model's maximum context length is 8192 tokens.", type: 'invalid_request_error', code: 'context_length_exceeded' } },
  'model-missing': { status: 404, error: { message: 'The model does not exist.', type: 'invalid_request_error', code: 'model_not_found' } },
  'server-error': { status: 500, error: { message: 'The server had an error while processing your request.', type: 'server_error', code: 'server_error' } }
}

const chunk = (delta: Record<string, unknown>, finish: string | null = null): string =>
  `data: ${JSON.stringify({ id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

const usageChunk = (): string => `data: ${JSON.stringify({ id: 'chatcmpl-fixture', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } })}\n\n`

async function readBody (request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return Buffer.concat(parts).toString('utf8')
}

function lastText (messages: unknown): string {
  const list = Array.isArray(messages) ? messages as Array<{ content?: unknown }> : []
  const content = list[list.length - 1]?.content
  if (typeof content === 'string') return content
  return Array.isArray(content) ? (content as Array<{ text?: string }>).map((part) => part.text ?? '').join('') : ''
}

export interface ModelServerOptions {
  /** Serve https with this certificate; the address names `host` when one is given. */
  readonly tls?: { readonly cert: string, readonly key: string }
  /** The host name `baseUrl` carries (a name the spec's resolver maps to this server); `127.0.0.1` when absent. */
  readonly host?: string
  /** Whose wire format the server speaks; the OpenAI chat-completions stream when absent. */
  readonly flavor?: Flavor
  /** The models an OpenAI-compatible or Anthropic server lists, when not the one it names by default. */
  readonly models?: readonly string[]
  /** What an Anthropic server calls the models it lists, by id: a model not named here is called `Claude Fixture`. */
  readonly names?: Readonly<Record<string, string>>
  /** The key the server accepts, sent the way the flavor's service takes it; any request without it is refused as that service refuses. No key is checked when absent. */
  readonly key?: string
}

/** Where each flavor's chat endpoint lives under the origin, and the address a connection to it is made to. */
const BASE_PATH: Readonly<Record<Flavor, string>> = { 'openai-compatible': '/v1', openai: '/v1', anthropic: '', gemini: '/v1beta/openai', xai: '/v1', openrouter: '/api/v1', ollama: '/v1' }

const eventLine = (type: string, data: Record<string, unknown>): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`

const OPENAI_ERRORS: Readonly<Record<string, { status: number, body: unknown }>> = Object.fromEntries(Object.entries(ERRORS).map(([plan, { status, error }]) => [plan, { status, body: { error } }]))

/** The same failures as Anthropic sends them. */
const ANTHROPIC_ERRORS: Readonly<Record<string, { status: number, body: unknown }>> = (() => {
  const failure = (status: number, type: string, message: string): { status: number, body: unknown } => ({ status, body: { type: 'error', error: { type, message } } })
  const spent = failure(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.')
  return {
    'plan-limit': spent,
    'workplace-limit': spent,
    quota: spent,
    'rate-limit': failure(429, 'rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit'),
    auth: failure(401, 'authentication_error', 'invalid x-api-key'),
    'too-large': failure(400, 'invalid_request_error', 'prompt is too long: 210000 tokens > 200000 maximum'),
    'model-missing': failure(404, 'not_found_error', 'model: unknown'),
    'server-error': failure(500, 'api_error', 'Internal server error')
  }
})()

/** The models each flavor's list holds: the one that answers, and some that do not. */
function listOf (flavor: Flavor, ids?: readonly string[], names: Readonly<Record<string, string>> = {}): unknown {
  const id = FLAVOR_MODEL[flavor]
  const listed = (ids: string[]): unknown => ({ object: 'list', data: ids.map((each) => ({ id: each, object: 'model', created: 1686935002, owned_by: 'fixture' })) })
  switch (flavor) {
    case 'openai': return listed([id, 'gpt-4o-mini', 'text-embedding-3-small', 'whisper-1'])
    case 'xai': return listed([id, 'grok-imagine-image'])
    case 'anthropic': {
      const held = ids ?? [id]
      return { data: held.map((each) => ({ id: each, type: 'model', display_name: names[each] ?? 'Claude Fixture', created_at: '2026-01-01T00:00:00Z', max_input_tokens: 200000, max_tokens: 64000, capabilities: { image_input: { supported: true } } })), first_id: held[0], has_more: false, last_id: held[held.length - 1] }
    }
    case 'gemini': return { models: [
      { name: `models/${id}`, version: '001', displayName: 'Gemini Fixture', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/text-embedding-004', version: '004', displayName: 'Embedding', inputTokenLimit: 2048, outputTokenLimit: 1, supportedGenerationMethods: ['embedContent'] }
    ] }
    case 'openrouter': return { data: [{ id, name: 'Vendor: Tools Model', created: 1, context_length: 200000, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, top_provider: { context_length: 190000, max_completion_tokens: 16000 }, supported_parameters: ['tools', 'max_tokens'] }] }
    case 'ollama': return { models: [{ name: id, model: id, details: { family: 'llama' } }, { name: 'nomic-embed-text:latest', model: 'nomic-embed-text:latest', details: { family: 'nomic-bert' } }] }
    default: return listed([...(ids ?? [id])])
  }
}

const SHOWN: Readonly<Record<string, unknown>> = {
  'llama3.2:latest': { details: { family: 'llama' }, model_info: { 'general.architecture': 'llama', 'llama.context_length': 131072 }, capabilities: ['completion', 'tools'] },
  'nomic-embed-text:latest': { details: { family: 'nomic-bert' }, model_info: { 'nomic-bert.context_length': 2048 }, capabilities: ['embedding'] }
}

export async function startModelServer (options: ModelServerOptions = {}): Promise<ModelServer> {
  const flavor = options.flavor ?? 'openai-compatible'
  const requests: RecordedRequest[] = []
  const plans: Plan[] = []
  let early = 0
  const waiters: Array<() => void> = []

  function sse (response: ServerResponse): void {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
  }

  function send (response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }

  /** Whether the key the request carries is the one this server takes, the way the flavor's service reads it. */
  function authorized (request: IncomingMessage): boolean {
    if (options.key === undefined) return true
    const url = request.url ?? ''
    if (flavor === 'anthropic') return request.headers['x-api-key'] === options.key
    if (flavor === 'gemini' && url.startsWith('/v1beta/models')) return request.headers['x-goog-api-key'] === options.key
    return request.headers.authorization === `Bearer ${options.key}`
  }

  function refuse (response: ServerResponse, plan: string): boolean {
    const failure = flavor === 'anthropic' ? ANTHROPIC_ERRORS[plan] : OPENAI_ERRORS[plan]
    if (failure === undefined) return false
    send(response, failure.status, failure.body)
    return true
  }

  function playCompletions (plan: Plan, response: ServerResponse): void {
    if (plan === 'redirect') {
      response.writeHead(302, { location: 'http://127.0.0.1:9/elsewhere' })
      response.end()
      return
    }
    sse(response)
    if (plan === 'tool') {
      response.write(chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'get_time', arguments: '' } }] }))
      response.write(chunk({ tool_calls: [{ index: 0, function: { arguments: '{"zo' } }] }))
      response.write(chunk({ tool_calls: [{ index: 0, function: { arguments: 'ne":"UTC"}' } }] }))
      response.write(chunk({}, 'tool_calls'))
      response.write(usageChunk())
      response.end('data: [DONE]\n\n')
    } else if (plan === 'hang') {
      response.write(chunk({ role: 'assistant', content: 'Starting' }))
    } else if (plan === 'drop') {
      response.write(chunk({ role: 'assistant', content: 'Starting' }))
      setTimeout(() => { response.socket?.destroy() }, 50)
    } else if (plan === 'stream-error') {
      response.write(chunk({ role: 'assistant', content: 'Starting' }))
      response.write(`data: ${JSON.stringify({ error: { message: 'The server had an error while processing your request.', type: 'server_error' } })}\n\n`)
      response.end()
    } else if (plan === 'refusal') {
      response.write(chunk({ role: 'assistant', content: '' }))
      response.write(chunk({}, 'content_filter'))
      response.end('data: [DONE]\n\n')
    } else {
      response.write(chunk({ role: 'assistant', content: 'Hello' }))
      response.write(chunk({ content: ', ' }))
      response.write(chunk({ content: 'world' }))
      response.write(chunk({}, 'stop'))
      response.write(usageChunk())
      response.end('data: [DONE]\n\n')
    }
  }

  const completed = (): string => eventLine('response.completed', { response: { id: 'resp_fixture', status: 'completed', usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } })
  const message = (text: string, status: string): Record<string, unknown> => ({ type: 'message', id: 'msg_fixture', role: 'assistant', status, content: text === '' ? [] : [{ type: 'output_text', text, annotations: [] }] })

  /** OpenAI's Responses stream: the events the library reads for a message and for a function call. */
  function playResponses (plan: Plan, response: ServerResponse): void {
    sse(response)
    response.write(eventLine('response.created', { response: { id: 'resp_fixture', status: 'in_progress' } }))
    if (plan === 'tool') {
      const call = { type: 'function_call', id: 'fc_fixture', call_id: 'call_1', name: 'get_time' }
      response.write(eventLine('response.output_item.added', { output_index: 0, item: { ...call, arguments: '', status: 'in_progress' } }))
      response.write(eventLine('response.function_call_arguments.delta', { item_id: 'fc_fixture', output_index: 0, delta: '{"zo' }))
      response.write(eventLine('response.function_call_arguments.delta', { item_id: 'fc_fixture', output_index: 0, delta: 'ne":"UTC"}' }))
      response.write(eventLine('response.function_call_arguments.done', { item_id: 'fc_fixture', output_index: 0, arguments: '{"zone":"UTC"}' }))
      response.write(eventLine('response.output_item.done', { output_index: 0, item: { ...call, arguments: '{"zone":"UTC"}', status: 'completed' } }))
      response.end(completed())
      return
    }
    response.write(eventLine('response.output_item.added', { output_index: 0, item: message('', 'in_progress') }))
    response.write(eventLine('response.content_part.added', { item_id: 'msg_fixture', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } }))
    const delta = (text: string): string => eventLine('response.output_text.delta', { item_id: 'msg_fixture', output_index: 0, content_index: 0, delta: text })
    if (plan === 'hang') {
      response.write(delta('Starting'))
    } else if (plan === 'drop') {
      response.write(delta('Starting'))
      setTimeout(() => { response.socket?.destroy() }, 50)
    } else if (plan === 'stream-error') {
      response.write(delta('Starting'))
      response.end(eventLine('error', { code: 'server_error', message: 'The server had an error while processing your request.' }))
    } else {
      for (const part of ['Hello', ', ', 'world']) response.write(delta(part))
      response.write(eventLine('response.output_text.done', { item_id: 'msg_fixture', output_index: 0, content_index: 0, text: 'Hello, world' }))
      response.write(eventLine('response.output_item.done', { output_index: 0, item: message('Hello, world', 'completed') }))
      response.end(completed())
    }
  }

  /** Anthropic's Messages stream. */
  function playMessages (plan: Plan, response: ServerResponse): void {
    sse(response)
    response.write(eventLine('message_start', { message: { id: 'msg_fixture', type: 'message', role: 'assistant', content: [], model: FLAVOR_MODEL.anthropic, stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } }))
    const finish = (reason: string, index = 0): void => {
      response.write(eventLine('content_block_stop', { index }))
      response.write(eventLine('message_delta', { delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 4 } }))
      response.end(eventLine('message_stop', {}))
    }
    if (plan === 'tool') {
      response.write(eventLine('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_time', input: {} } }))
      response.write(eventLine('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"zo' } }))
      response.write(eventLine('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: 'ne":"UTC"}' } }))
      finish('tool_use')
      return
    }
    if (plan === 'thinking-withheld' || plan === 'thinking-redacted') {
      // A step that thought and whose words the service does not send: a thinking block whose pieces are empty and that has a signature (the display the model was
      // asked for is not honoured), or a block it redacted. The text follows.
      if (plan === 'thinking-withheld') {
        response.write(eventLine('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }))
        for (let piece = 0; piece < 2; piece++) response.write(eventLine('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: '' } }))
        response.write(eventLine('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'fixture-signature' } }))
      } else {
        response.write(eventLine('content_block_start', { index: 0, content_block: { type: 'redacted_thinking', data: 'fixture-opaque' } }))
      }
      response.write(eventLine('content_block_stop', { index: 0 }))
      response.write(eventLine('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }))
      for (const part of ['Hello', ', ', 'world']) response.write(eventLine('content_block_delta', { index: 1, delta: { type: 'text_delta', text: part } }))
      finish('end_turn', 1)
      return
    }
    if (plan === 'thinking' || plan === 'thinking-tool' || plan === 'thinking-hang') {
      response.write(eventLine('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }))
      for (const part of ['Weighing ', 'the two options.']) response.write(eventLine('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: part } }))
      response.write(eventLine('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'fixture-signature' } }))
      response.write(eventLine('content_block_stop', { index: 0 }))
      response.write(eventLine('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }))
      // `thinking-tool` is a step that thinks, says what it will do and asks for a tool; `thinking-hang` thinks, begins to answer and never ends.
      const words = plan === 'thinking' ? ['Hello', ', ', 'world'] : plan === 'thinking-tool' ? ['Let me ', 'look.'] : ['Starting']
      for (const part of words) response.write(eventLine('content_block_delta', { index: 1, delta: { type: 'text_delta', text: part } }))
      if (plan === 'thinking') {
        finish('end_turn', 1)
      } else if (plan === 'thinking-tool') {
        response.write(eventLine('content_block_stop', { index: 1 }))
        response.write(eventLine('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_time', input: {} } }))
        response.write(eventLine('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '{"zo' } }))
        response.write(eventLine('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: 'ne":"UTC"}' } }))
        finish('tool_use', 2)
      }
      return
    }
    response.write(eventLine('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }))
    const delta = (text: string): string => eventLine('content_block_delta', { index: 0, delta: { type: 'text_delta', text } })
    if (plan === 'hang') {
      response.write(delta('Starting'))
    } else if (plan === 'drop') {
      response.write(delta('Starting'))
      setTimeout(() => { response.socket?.destroy() }, 50)
    } else if (plan === 'stream-error') {
      response.write(delta('Starting'))
      response.end(eventLine('error', { error: { type: 'overloaded_error', message: 'Overloaded' } }))
    } else {
      for (const part of ['Hello', ', ', 'world']) response.write(delta(part))
      finish('end_turn')
    }
  }

  function play (plan: Plan, response: ServerResponse): void {
    const ended = (): void => { early += 1; for (const wake of waiters.splice(0)) wake() }
    response.once('close', () => { if (!response.writableEnded) ended() })
    if (refuse(response, plan)) return
    if (flavor === 'anthropic') playMessages(plan, response)
    else if (flavor === 'openai' || flavor === 'xai') playResponses(plan, response)
    else playCompletions(plan, response)
  }

  const chatPath = flavor === 'anthropic' ? '/v1/messages' : flavor === 'openai' || flavor === 'xai' ? '/responses' : '/chat/completions'

  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    void (async () => {
      const raw = await readBody(request)
      let body: { model?: string, messages?: unknown, input?: unknown, tools?: Array<{ name?: string, function?: { name?: string } }>, stream?: boolean } = {}
      try { body = JSON.parse(raw) as typeof body } catch { /* a request that is not JSON is recorded as empty */ }
      const conversation = body.messages ?? body.input
      const pathname = (request.url ?? '').split('?')[0] ?? ''
      requests.push({
        method: request.method ?? '',
        path: request.url ?? '',
        authorization: request.headers.authorization,
        model: body.model,
        messages: Array.isArray(conversation) ? conversation.length : 0,
        tools: (body.tools ?? []).map((tool) => tool.function?.name ?? tool.name ?? ''),
        stream: body.stream === true,
        last: lastText(conversation),
        headers: Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : value])),
        body: raw
      })
      if (!authorized(request)) {
        refuse(response, 'auth')
        return
      }
      if (request.method === 'GET' && (pathname.endsWith('/models') || pathname === '/api/tags')) {
        send(response, 200, listOf(flavor, options.models, options.names))
        return
      }
      if (request.method === 'POST' && pathname === '/api/show') {
        send(response, 200, SHOWN[(JSON.parse(raw) as { model?: string }).model ?? ''] ?? {})
        return
      }
      if (request.method !== 'POST' || !pathname.endsWith(chatPath)) {
        response.writeHead(404, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'not found', code: 'not_found' } }))
        return
      }
      play(plans.shift() ?? 'text', response)
    })()
  }
  const server: Server = options.tls === undefined ? createServer(handle) : createSecureServer(options.tls, handle)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = (server.address() as AddressInfo).port
  return {
    baseUrl: `${options.tls === undefined ? 'http' : 'https'}://${options.host ?? '127.0.0.1'}:${String(port)}${BASE_PATH[flavor]}`,
    port,
    requests,
    queue: (...next) => { plans.push(...next) },
    closedEarly: () => early,
    waitClosed: async (count, timeoutMs = 10_000) => {
      const deadline = Date.now() + timeoutMs
      while (early < count) {
        if (Date.now() > deadline) throw new Error(`no socket closed early within ${String(timeoutMs)} ms (${String(early)} of ${String(count)})`)
        await new Promise<void>((resolve) => { waiters.push(resolve); setTimeout(resolve, 100) })
      }
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}

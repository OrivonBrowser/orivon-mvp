// A server that speaks the OpenAI chat-completions stream on a loopback port, for the specs and unit tests of the model providers. It streams
// text, a tool call and usage, and fails in each way a provider can fail, one plan per request (the queue, or `text` once it is empty). It
// records what each request carried and which sockets the client closed before the answer was over.
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'

export type Plan = 'text' | 'tool' | 'hang' | 'drop' | 'plan-limit' | 'workplace-limit' | 'quota' | 'rate-limit' | 'auth' | 'too-large' | 'model-missing' | 'server-error' | 'stream-error' | 'refusal' | 'redirect'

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
}

export async function startModelServer (options: ModelServerOptions = {}): Promise<ModelServer> {
  const requests: RecordedRequest[] = []
  const plans: Plan[] = []
  let early = 0
  const waiters: Array<() => void> = []

  function sse (response: ServerResponse): void {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
  }

  function play (plan: Plan, response: ServerResponse): void {
    const ended = (): void => { early += 1; for (const wake of waiters.splice(0)) wake() }
    response.once('close', () => { if (!response.writableEnded) ended() })
    const failure = ERRORS[plan]
    if (failure !== undefined) {
      response.writeHead(failure.status, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: failure.error }))
      return
    }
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

  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    void (async () => {
      const raw = await readBody(request)
      let body: { model?: string, messages?: unknown, tools?: Array<{ function?: { name?: string } }>, stream?: boolean } = {}
      try { body = JSON.parse(raw) as typeof body } catch { /* a request that is not JSON is recorded as empty */ }
      requests.push({
        method: request.method ?? '',
        path: request.url ?? '',
        authorization: request.headers.authorization,
        model: body.model,
        messages: Array.isArray(body.messages) ? body.messages.length : 0,
        tools: (body.tools ?? []).map((tool) => tool.function?.name ?? ''),
        stream: body.stream === true,
        last: lastText(body.messages)
      })
      if (request.method !== 'POST' || !(request.url ?? '').endsWith('/chat/completions')) {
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
    baseUrl: `${options.tls === undefined ? 'http' : 'https'}://${options.host ?? '127.0.0.1'}:${String(port)}/v1`,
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

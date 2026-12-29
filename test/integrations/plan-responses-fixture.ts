// A stand-in for the Responses route of the ChatGPT plan: it streams the events of an answer, a tool call and the usage, and fails with each code the
// route is documented to send, one plan per request (the queue, or `text` once it is empty). It keeps every request as it arrived, so a test can
// say what the route was and was not sent. It answers as a function of the request, so a unit test calls it without a socket and a spec puts a
// server in front of it (`plan-server.ts`).
import type { FixtureRequest, FixtureResponse } from './plan-auth-fixture.js'

export type ResponsesPlan = 'text' | 'tool' | 'usage-limit' | 'usage-limit-in-stream' | 'workplace-limit' | 'not-eligible' | 'usage-unavailable' | 'unsupported' | 'route-not-supported' | 'invalid-user' | 'unauthorized' | 'detail-only' | 'model-missing'

export interface SeenResponsesRequest {
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: Record<string, unknown>
}

export interface ResponsesFixture {
  handle (request: FixtureRequest & { readonly headers?: Readonly<Record<string, string>> }): FixtureResponse
  readonly seen: SeenResponsesRequest[]
  /** The plans the next requests follow, in order. */
  queue (...plans: ResponsesPlan[]): void
  /** The access token the route accepts, or undefined to accept any. A request with another is answered 401. */
  accept: string | undefined
}

const ERRORS: Readonly<Record<string, { readonly status: number, readonly code: string, readonly message: string }>> = {
  'usage-limit': { status: 429, code: 'subscription_sharing_usage_limit_exceeded', message: 'The usage limit of the plan is spent.' },
  'workplace-limit': { status: 429, code: 'subscription_sharing_workplace_individual_usage_limit_exceeded', message: 'The workplace limit of the person is spent.' },
  'not-eligible': { status: 403, code: 'subscription_sharing_user_not_eligible', message: 'Plan access is blocked for this user.' },
  'usage-unavailable': { status: 503, code: 'subscription_sharing_usage_unavailable', message: 'Usage could not be checked.' },
  unsupported: { status: 400, code: 'subscription_sharing_unsupported_capability', message: 'A capability is not supported.' },
  'route-not-supported': { status: 403, code: 'subscription_sharing_route_not_supported', message: 'This route is not supported.' },
  'invalid-user': { status: 401, code: 'subscription_sharing_invalid_user', message: 'The subscriber could not be validated.' },
  'model-missing': { status: 404, code: 'model_not_found', message: 'The model does not exist.' }
}

const event = (type: string, data: Record<string, unknown>): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`

const header = (id: string): string => event('response.created', { response: { id, object: 'response', status: 'in_progress', output: [] } })

function completed (id: string, output: unknown[]): string {
  return event('response.completed', { response: { id, object: 'response', status: 'completed', output, usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } })
}

function textAnswer (): string {
  const message = { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Hello, world', annotations: [] }] }
  return header('resp_1') +
    event('response.output_item.added', { output_index: 0, item: { type: 'message', id: 'msg_1', role: 'assistant', status: 'in_progress', content: [] } }) +
    event('response.content_part.added', { item_id: 'msg_1', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } }) +
    event('response.output_text.delta', { item_id: 'msg_1', output_index: 0, content_index: 0, delta: 'Hello' }) +
    event('response.output_text.delta', { item_id: 'msg_1', output_index: 0, content_index: 0, delta: ', ' }) +
    event('response.output_text.delta', { item_id: 'msg_1', output_index: 0, content_index: 0, delta: 'world' }) +
    event('response.output_text.done', { item_id: 'msg_1', output_index: 0, content_index: 0, text: 'Hello, world' }) +
    event('response.content_part.done', { item_id: 'msg_1', output_index: 0, content_index: 0, part: message.content[0] }) +
    event('response.output_item.done', { output_index: 0, item: message }) +
    completed('resp_1', [message])
}

function toolAnswer (): string {
  const call = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_time', arguments: '{"zone":"UTC"}', status: 'completed' }
  return header('resp_2') +
    event('response.output_item.added', { output_index: 0, item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'get_time', arguments: '', status: 'in_progress' } }) +
    event('response.function_call_arguments.delta', { item_id: 'fc_1', output_index: 0, delta: '{"zo' }) +
    event('response.function_call_arguments.delta', { item_id: 'fc_1', output_index: 0, delta: 'ne":"UTC"}' }) +
    event('response.function_call_arguments.done', { item_id: 'fc_1', output_index: 0, arguments: '{"zone":"UTC"}' }) +
    event('response.output_item.done', { output_index: 0, item: call }) +
    completed('resp_2', [call])
}

/** A usage limit that arrives after the answer began, as the failed event of the stream. */
function failedInStream (): string {
  return header('resp_3') +
    event('response.output_item.added', { output_index: 0, item: { type: 'message', id: 'msg_3', role: 'assistant', status: 'in_progress', content: [] } }) +
    event('response.content_part.added', { item_id: 'msg_3', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } }) +
    event('response.output_text.delta', { item_id: 'msg_3', output_index: 0, content_index: 0, delta: 'Starting' }) +
    event('response.failed', { response: { id: 'resp_3', object: 'response', status: 'failed', error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'The usage limit of the plan is spent.' } } })
}

export function createResponsesFixture (): ResponsesFixture {
  const plans: ResponsesPlan[] = []
  const fixture: ResponsesFixture = {
    seen: [],
    accept: undefined,
    queue: (...next) => { plans.push(...next) },
    handle ({ method, url, body = '', headers = {} }) {
      const { pathname } = new URL(url)
      let parsed: Record<string, unknown> = {}
      try {
        parsed = JSON.parse(body) as Record<string, unknown>
      } catch {
        parsed = {}
      }
      fixture.seen.push({ method, path: pathname, headers, body: parsed })
      const json = (status: number, payload: unknown): FixtureResponse => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
      if (pathname !== '/v1/responses' || method !== 'POST') return json(403, { error: { code: 'subscription_sharing_route_not_supported', message: 'This route is not supported.' } })
      const bearer = /^Bearer (.+)$/i.exec(headers['authorization'] ?? '')?.[1]
      if (bearer === undefined || (fixture.accept !== undefined && bearer !== fixture.accept)) return json(401, { detail: 'The access token was not accepted.' })
      const plan = plans.shift() ?? 'text'
      if (plan === 'unauthorized') return json(401, { detail: 'The access token was not accepted.' })
      if (plan === 'detail-only') return json(401, { detail: 'No permission.' })
      const failure = ERRORS[plan]
      if (failure !== undefined) return json(failure.status, { error: { code: failure.code, message: failure.message, type: 'invalid_request_error' } })
      const stream = plan === 'tool' ? toolAnswer() : plan === 'usage-limit-in-stream' ? failedInStream() : textAnswer()
      return { status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: stream }
    }
  }
  return fixture
}

/** A `fetch` that answers as the route does, for the unit tests. */
export function responsesFetch (fixture: ResponsesFixture): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, name) => { headers[name] = value })
    const answer = fixture.handle({ method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : '', headers })
    return new Response(answer.body, { status: answer.status, headers: answer.headers })
  }
}

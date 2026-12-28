import { describe, expect, it } from 'vitest'
import type { FailureKind } from '../../../../standards/llm/failure-words.js'
import { classifyFailure } from '../failure-kinds.js'
import type { FailureEvidence } from '../failure-kinds.js'

const body = (code: string, message = 'x'): string => JSON.stringify({ error: { code, message } })

describe('the kind of a failed call', () => {
  it.each<[string, FailureEvidence, FailureKind]>([
    ['the plan code OpenAI sends when a shared plan is spent', { status: 429, body: body('subscription_sharing_usage_limit_exceeded') }, 'usage-limit'],
    ['the plan code for an individual in a workplace', { status: 429, body: body('subscription_sharing_workplace_individual_usage_limit_exceeded') }, 'usage-limit'],
    ['the code of a spent quota, which wears a 429', { status: 429, body: body('insufficient_quota') }, 'usage-limit'],
    ['the plan code the Codex route sends', { status: 429, body: body('usage_limit_reached') }, 'usage-limit'],
    ['a balance too low, under a 400', { status: 400, body: body('invalid_request_error', 'Your credit balance is too low to access the API') }, 'usage-limit'],
    ['a payment required status', { status: 402 }, 'usage-limit'],
    ['a team that used all its credits', { status: 403, body: 'Your team has either used all available credits or reached its monthly spending limit' }, 'usage-limit'],
    ['the plan code for a person the plan is not open to', { status: 403, body: body('subscription_sharing_user_not_eligible', 'Plan access is blocked for this user') }, 'rejected'],
    ['the plan code for a request the plan does not serve', { status: 400, body: body('subscription_sharing_unsupported_capability') }, 'rejected'],
    ['the plan code for a route the plan does not serve', { status: 403, body: body('subscription_sharing_route_not_supported') }, 'rejected'],
    ['the plan code for a subscriber that could not be validated, which asks for no new sign-in', { status: 401, body: body('subscription_sharing_invalid_user') }, 'rejected'],
    ['the plan codes for a permission context the route does not accept', { status: 403, body: body('chatpass_v2_scope_not_authorized') }, 'rejected'],
    ['the plan code for usage that could not be checked now', { status: 503, body: body('subscription_sharing_usage_unavailable') }, 'connection'],
    ['the plan code for a user that could not be looked up now', { status: 503, body: body('subscription_sharing_user_unavailable') }, 'connection'],
    ['a plan code that arrives in the failed event of a stream that had begun, with no status', { message: 'subscription_sharing_usage_limit_exceeded: the limit is spent' }, 'usage-limit'],
    ['a plan code whose words mention a limit of usage but are not the limit', { status: 403, body: body('subscription_sharing_user_not_eligible', 'your usage limit policy blocks this') }, 'rejected'],
    ['a rejected key', { status: 401, body: body('invalid_api_key') }, 'auth'],
    ['a forbidden key', { status: 403 }, 'auth'],
    ['a key the provider reports as not valid, under a 400', { status: 400, body: body('API_KEY_INVALID', 'API key not valid') }, 'auth'],
    ['a plain rate limit', { status: 429, body: body('rate_limit_exceeded') }, 'rate-limit'],
    ['an overloaded service', { status: 529, body: '{"type":"error","error":{"type":"overloaded_error"}}' }, 'rate-limit'],
    ['a payload the provider refuses as too large', { status: 413 }, 'too-large'],
    ['a context length error under a 400', { status: 400, body: body('context_length_exceeded') }, 'too-large'],
    ['an overflow the library recognised', { message: 'something no pattern knows', overflow: true }, 'too-large'],
    ['a model the provider does not have', { status: 404, body: body('model_not_found') }, 'model-unavailable'],
    ['a local server that has not pulled the model', { status: 400, body: 'model "llama" not found, try pulling it first' }, 'model-unavailable'],
    ['a gateway timeout', { status: 504 }, 'timeout'],
    ['a call whose time ran out', { timedOut: true }, 'timeout'],
    ['a request timeout status', { status: 408 }, 'timeout'],
    ['a server that refuses the connection', { message: 'connect ECONNREFUSED 127.0.0.1:11434' }, 'connection'],
    ['a name that does not resolve', { message: 'getaddrinfo ENOTFOUND api.example.test' }, 'connection'],
    ['a server error', { status: 503 }, 'connection'],
    ['a stream that ended with no finish', { message: 'Stream ended without finish_reason' }, 'connection'],
    ['a refusal the other kinds do not name', { status: 400, body: body('invalid_request_error', 'unsupported parameter') }, 'rejected'],
    ['a request the road refused for where its server is', { local: true, message: 'the name of the server leads to this computer or a local network, so nothing was sent' }, 'local-address'],
    ['a refused road, whatever else the wire seems to show', { local: true, status: 503, message: 'socket' }, 'local-address'],
    ['a name that could not be looked up, which is a server that cannot be reached', { message: 'the name of the server could not be looked up, so nothing was sent' }, 'connection']
  ])('is read from %s', (_name, evidence, kind) => {
    expect(classifyFailure(evidence)).toBe(kind)
  })

  it('reads a usage limit before a rate limit, since vendors send both under a 429', () => {
    expect(classifyFailure({ status: 429, body: body('subscription_sharing_usage_limit_exceeded', 'rate limit') })).toBe('usage-limit')
  })

  it('reads only the start of a body', () => {
    const late = `${' '.repeat(5000)}insufficient_quota`
    expect(classifyFailure({ status: 400, body: late })).toBe('rejected')
  })
})

describe('a refusal that quotes the request', () => {
  const quoting = (words: string): string => JSON.stringify({ error: { type: 'invalid_request_error', code: 'invalid_function_parameters', message: `Invalid schema for function 'f': ${words}` } })

  it('is not read as a spent plan for the words it quotes', () => {
    for (const words of ['usage limit', 'insufficient_quota', 'subscription_sharing_usage_limit_exceeded', 'your credit balance is too low']) {
      expect(classifyFailure({ status: 400, body: quoting(words), message: `400 ${quoting(words)}` }), words).toBe('rejected')
      expect(classifyFailure({ status: 422, body: quoting(words) }), words).toBe('rejected')
    }
  })

  it('still is one when the service names it in its code', () => {
    expect(classifyFailure({ status: 400, body: JSON.stringify({ error: { code: 'billing_hard_limit_reached', message: 'no' } }) })).toBe('usage-limit')
  })
})

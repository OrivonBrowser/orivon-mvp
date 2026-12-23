// The failure map against the errors each service documents for its API: the status and the body a service sends, and the kind the base reads from them.
// The bodies are the shapes in each service's reference (an invented key or message, never a recorded one).
import { describe, expect, it } from 'vitest'
import { classifyFailure } from '../failure-kinds.js'
import type { FailureKind } from '../../../../standards/llm/failure-words.js'
import type { FailureEvidence } from '../failure-kinds.js'

const json = (value: unknown): string => JSON.stringify(value)
const anthropic = (type: string, message: string): string => json({ type: 'error', error: { type, message } })
const google = (code: number, status: string, message: string): string => json([{ error: { code, message, status } }])
const openai = (code: string, message: string, type = 'invalid_request_error'): string => json({ error: { message, type, param: null, code } })
const openrouter = (code: number, message: string): string => json({ error: { code, message } })

type Row = [string, FailureEvidence, FailureKind]

const ANTHROPIC: Row[] = [
  ['a key it does not know', { status: 401, body: anthropic('authentication_error', 'invalid x-api-key') }, 'auth'],
  ['a key without the permission', { status: 403, body: anthropic('permission_error', 'Your API key does not have permission to use the specified resource.') }, 'auth'],
  ['an account that owes a payment', { status: 402, body: anthropic('billing_error', 'There is an issue with your billing details.') }, 'usage-limit'],
  ['a balance too low, under a 400', { status: 400, body: anthropic('invalid_request_error', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.') }, 'usage-limit'],
  ['a model it does not have', { status: 404, body: anthropic('not_found_error', 'model: claude-unknown') }, 'model-unavailable'],
  ['a request that is too large', { status: 413, body: anthropic('request_too_large', 'Request exceeds the maximum allowed number of bytes.') }, 'too-large'],
  ['a prompt longer than the window', { status: 400, body: anthropic('invalid_request_error', 'prompt is too long: 210000 tokens > 200000 maximum') }, 'too-large'],
  ['a rate limit', { status: 429, body: anthropic('rate_limit_error', 'Number of request tokens has exceeded your per-minute rate limit') }, 'rate-limit'],
  ['an overloaded service', { status: 529, body: anthropic('overloaded_error', 'Overloaded') }, 'rate-limit'],
  ['a server error', { status: 500, body: anthropic('api_error', 'Internal server error') }, 'connection'],
  ['a timeout', { status: 504, body: anthropic('timeout_error', 'Request timed out') }, 'timeout']
]

const OPENAI: Row[] = [
  ['a key it does not know', { status: 401, body: openai('invalid_api_key', 'Incorrect API key provided: sk-proj-********. You can find your API key at https://platform.openai.com/account/api-keys.') }, 'auth'],
  ['a spent quota', { status: 429, body: openai('insufficient_quota', 'You exceeded your current quota, please check your plan and billing details.') }, 'usage-limit'],
  ['an account without billing', { status: 429, body: openai('billing_not_active', 'Your account is not active, please check your billing details on our website.') }, 'usage-limit'],
  ['a rate limit', { status: 429, body: openai('rate_limit_exceeded', 'Rate limit reached for gpt-x in organization org-x on requests per min (RPM): Limit 3, Used 3, Requested 1.', 'requests') }, 'rate-limit'],
  ['a model it does not have', { status: 404, body: openai('model_not_found', 'The model `gpt-unknown` does not exist or you do not have access to it.') }, 'model-unavailable'],
  ['a conversation longer than the window', { status: 400, body: openai('context_length_exceeded', "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.") }, 'too-large'],
  ['a server error', { status: 500, body: openai('server_error', 'The server had an error while processing your request.', 'server_error') }, 'connection']
]

const GEMINI: Row[] = [
  ['a key it does not know', { status: 400, body: google(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.') }, 'auth'],
  ['a key without permission', { status: 403, body: google(403, 'PERMISSION_DENIED', 'Method doesn\'t allow unregistered callers (callers without established identity).') }, 'auth'],
  ['a spent quota', { status: 429, body: google(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota, please check your plan and billing details.') }, 'usage-limit'],
  ['a busy quota', { status: 429, body: google(429, 'RESOURCE_EXHAUSTED', 'Resource has been exhausted (e.g. check quota).') }, 'rate-limit'],
  ['a model it does not have', { status: 404, body: google(404, 'NOT_FOUND', 'models/gemini-unknown is not found for API version v1beta, or is not supported for generateContent.') }, 'model-unavailable'],
  ['more input than the model takes', { status: 400, body: google(400, 'INVALID_ARGUMENT', 'The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).') }, 'too-large'],
  ['an overloaded model', { status: 503, body: google(503, 'UNAVAILABLE', 'The model is overloaded. Please try again later.') }, 'rate-limit'],
  ['a deadline that passed', { status: 504, body: google(504, 'DEADLINE_EXCEEDED', 'The request timed out. Please try again.') }, 'timeout']
]

const XAI: Row[] = [
  ['a key it does not know', { status: 400, body: json({ code: 'Client specified an invalid argument', error: 'Incorrect API key provided: xai-****. You can obtain an API key from https://console.x.ai.' }) }, 'auth'],
  ['a caller without permission', { status: 403, body: json({ code: 'The caller does not have permission to execute the specified operation', error: 'denied' }) }, 'auth'],
  ['a team out of credits', { status: 429, body: json({ code: 'Some resource has been exhausted', error: 'Your team has either used all available credits or reached its monthly spending limit. To continue making API requests, please purchase more credits or raise your spending limit.' }) }, 'usage-limit'],
  ['a model it does not have', { status: 404, body: json({ code: 'Some requested entity was not found', error: 'The model grok-unknown does not exist or your team does not have access to it.' }) }, 'model-unavailable'],
  ['a rate limit', { status: 429, body: json({ code: 'Too many requests', error: 'Rate limit reached' }) }, 'rate-limit']
]

const OPENROUTER: Row[] = [
  ['no credentials', { status: 401, body: openrouter(401, 'No auth credentials found') }, 'auth'],
  ['credits spent', { status: 402, body: openrouter(402, 'Insufficient credits. Add more using https://openrouter.ai/credits') }, 'usage-limit'],
  ['an input its moderation flagged', { status: 403, body: openrouter(403, 'Your chosen model requires moderation and your input was flagged') }, 'rejected'],
  ['a model with no endpoint', { status: 404, body: openrouter(404, 'No endpoints found for unknown/model') }, 'model-unavailable'],
  ['a request timeout', { status: 408, body: openrouter(408, 'Your request timed out') }, 'timeout'],
  ['a rate limit', { status: 429, body: openrouter(429, 'Rate limit exceeded: free-models-per-day') }, 'rate-limit'],
  ['a conversation longer than the window', { status: 400, body: openrouter(400, "This endpoint's maximum context length is 8192 tokens. However, you requested about 20000 tokens") }, 'too-large'],
  ['a provider behind it that failed', { status: 502, body: openrouter(502, 'Provider returned error') }, 'connection']
]

const OLLAMA: Row[] = [
  ['a model that was not pulled', { status: 404, body: json({ error: { message: 'model "nope" not found, try pulling it first', type: 'api_error' } }) }, 'model-unavailable'],
  ['a model that cannot call tools', { status: 400, body: json({ error: { message: 'registry.ollama.ai/library/gemma:2b does not support tools', type: 'api_error' } }) }, 'rejected'],
  ['a server behind a proxy that wants a key', { status: 401, body: json({ error: 'unauthorized' }) }, 'auth'],
  ['a runner that stopped', { status: 500, body: json({ error: 'llama runner process has terminated' }) }, 'connection'],
  ['a server that is not running', { message: 'connect ECONNREFUSED 127.0.0.1:11434' }, 'connection']
]

describe.each<[string, Row[]]>([
  ['Anthropic', ANTHROPIC],
  ['OpenAI', OPENAI],
  ['Gemini', GEMINI],
  ['xAI', XAI],
  ['OpenRouter', OPENROUTER],
  ['Ollama', OLLAMA]
])('what %s sends when a call cannot be answered', (_service, rows) => {
  it.each(rows)('is read from %s', (_name, evidence, kind) => {
    expect(classifyFailure(evidence)).toBe(kind)
  })
})

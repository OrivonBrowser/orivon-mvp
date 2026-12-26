// Why a model provider could not answer, read from what the wire showed (a status and the body that came with it) and what the library said. The kinds and
// the person's words for them are `standards/llm/failure-words.ts`; the codes and phrases here are the services' own.
import type { FailureKind } from '../../../standards/llm/failure-words.js'

/** What is known of a failed call. Every field is optional: a call that never connected has no status, one cancelled by the person has nothing. */
export interface FailureEvidence {
  readonly status?: number
  /** The start of the body of the response that failed the call. */
  readonly body?: string
  /** What the library or the network layer said. */
  readonly message?: string
  /** The library found the request too large for the model (`isContextOverflow`). */
  readonly overflow?: boolean
  /** The call ended because its time ran out. */
  readonly timedOut?: boolean
  /** The road refused the request for where its server is: this computer, a local network, or an address that could not be told. Nothing the server said is evidence then. */
  readonly local?: boolean
}

/** How much of a body is read for its error code: enough for any vendor's error object, never a whole answer. */
const BODY_WINDOW = 4096

/**
 * The codes and phrases each vendor uses when the person's plan or balance is spent. OpenAI's two sharing codes are the plan's; the rest are the
 * equivalents the library knows: a spent quota or billing limit, a balance too low, credits used up, a usage limit reached.
 */
const USAGE_LIMIT = [
  'subscription_sharing_usage_limit_exceeded',
  'subscription_sharing_workplace_individual_usage_limit_exceeded',
  'usage_limit_reached',
  'usage_limit_exceeded',
  'insufficient_quota',
  'billing_hard_limit_reached',
  'exceeded your current quota',
  'credit balance is too low',
  'insufficient credits',
  'insufficient balance',
  'out of credits',
  'used all available credits',
  'monthly spending limit',
  'billing_not_active',
  'account is not active',
  'usage limit'
]

/**
 * The codes of the ChatGPT plan's route and the kind each is. Only a spent plan is `usage-limit`. A person who is not eligible, a route or a
 * capability the plan does not serve, and a subscriber the service could not validate are `rejected`: signing in again changes none of them. A
 * service that could not check the usage or the user for now is `connection`: the sign-in is kept and the next call tries again.
 */
const PLAN_CODES: ReadonlyArray<readonly [string, FailureKind]> = [
  ['subscription_sharing_usage_limit_exceeded', 'usage-limit'],
  ['subscription_sharing_workplace_individual_usage_limit_exceeded', 'usage-limit'],
  ['subscription_sharing_user_not_eligible', 'rejected'],
  ['subscription_sharing_unsupported_capability', 'rejected'],
  ['subscription_sharing_route_not_supported', 'rejected'],
  ['subscription_sharing_invalid_user', 'rejected'],
  ['chatpass_v2_', 'rejected'],
  ['subscription_sharing_usage_unavailable', 'connection'],
  ['subscription_sharing_user_unavailable', 'connection']
]

const TOO_LARGE = [
  'context_length_exceeded',
  'request_too_large',
  'prompt is too long',
  'maximum context length',
  'exceeds the context window',
  'input token count',
  'maximum number of tokens allowed',
  'reduce the length of the messages',
  'payload too large'
]

const MODEL_UNAVAILABLE = [
  'model_not_found',
  'model not found',
  'no such model',
  'model_not_available',
  'does not exist',
  'is not found for api version',
  'try pulling it first'
]

/** A service that read the request and would not take it: the person's key is fine, so this is not a sign-in problem even when it wears a 403. */
const REFUSED = ['input was flagged', 'requires moderation']

const AUTH = [
  'invalid_api_key',
  'incorrect api key',
  'invalid x-api-key',
  'api_key_invalid',
  'api key not valid',
  'authentication_error',
  'permission_error',
  'permission_denied',
  'unauthorized',
  'unauthenticated'
]

const RATE_LIMIT = ['rate_limit', 'rate limit', 'too many requests', 'overloaded', 'resource_exhausted', 'capacity exceeded']

const TIMEOUT = ['timed out', 'timeout', 'etimedout', 'deadline exceeded']

const CONNECTION = ['econnrefused', 'econnreset', 'enotfound', 'epipe', 'ehostunreach', 'enetunreach', 'fetch failed', 'network', 'socket', 'terminated', 'other side closed', 'stream ended without finish_reason']

/** The statuses of a service that read a request and would not take it: its words may quote the request, which whoever made the call wrote. */
const QUOTES_THE_REQUEST: ReadonlySet<number> = new Set([400, 422])

/** The sentences that open a service's own message for a spent balance under one of those statuses: nothing of the request comes before them. */
const SPENT_OPENINGS = ['your credit balance is too low']

/** The code fields of an error body, and the message the service wrote; nothing for a body that is not one whole JSON object. */
function errorFields (body: string): { readonly codes: readonly string[], readonly message: string } {
  const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch { return { codes: [], message: '' } }
  const whole = object(parsed)
  const error = object(whole.error)
  const codes = [error.code, error.type, whole.code, whole.type].flatMap((code) => typeof code === 'string' ? [code.toLowerCase()] : [])
  const message = [error.message, whole.error, whole.message].find((said) => typeof said === 'string') as string | undefined
  return { codes, message: (message ?? '').toLowerCase() }
}

const mentions = (haystack: string, words: readonly string[]): boolean => words.some((word) => haystack.includes(word))

/**
 * The kind of a failed call. A usage limit is read before anything else: vendors send it under a 400, a 402, a 403 and a 429 alike, and the plan's own codes
 * are read before the status they wear. Under a status that quotes the request, a plan is spent only when the service's own code or opening words say so: a
 * spent plan is left alone for every caller, which no caller's words may bring about.
 */
export function classifyFailure (evidence: FailureEvidence): FailureKind {
  const { status } = evidence
  if (evidence.local === true) return 'local-address'
  const text = `${(evidence.body ?? '').slice(0, BODY_WINDOW)}\n${evidence.message ?? ''}`.toLowerCase()
  const quoting = status !== undefined && QUOTES_THE_REQUEST.has(status)
  const said = quoting ? errorFields(evidence.body ?? '') : undefined
  const spentText = said === undefined ? text : said.codes.join('\n')
  const plan = PLAN_CODES.find(([code]) => spentText.includes(code))
  if (plan !== undefined) return plan[1]
  if (status === 402 || mentions(spentText, USAGE_LIMIT) || SPENT_OPENINGS.some((opening) => said?.message.startsWith(opening) === true)) return 'usage-limit'
  if (status === 413 || evidence.overflow === true || mentions(text, TOO_LARGE)) return 'too-large'
  if (status === 404 || mentions(text, MODEL_UNAVAILABLE)) return 'model-unavailable'
  if (mentions(text, REFUSED)) return 'rejected'
  if (status === 401 || status === 403 || mentions(text, AUTH)) return 'auth'
  if (status === 429 || status === 529 || mentions(text, RATE_LIMIT)) return 'rate-limit'
  if (evidence.timedOut === true || status === 408 || status === 504 || mentions(text, TIMEOUT)) return 'timeout'
  if (status === undefined || status >= 500 || mentions(text, CONNECTION)) return 'connection'
  return 'rejected'
}

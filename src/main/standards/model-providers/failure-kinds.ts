// Why a model provider could not answer, as a kind the router and the Models page read. A provider answers `unavailable` for each of them and
// names the kind as the reason, so the next provider is asked (before the first item) and the person is told what to fix. The evidence is what
// the wire showed (a status and the body that came with it) and what the library said; the kind never carries either.
import { fail } from '../../../broker/errors.js'
import type { OrivonError } from '../../../contracts/index.js'

export const FAILURE_KINDS = ['auth', 'usage-limit', 'rate-limit', 'too-large', 'model-unavailable', 'timeout', 'connection', 'rejected'] as const
export type FailureKind = typeof FAILURE_KINDS[number]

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

const mentions = (haystack: string, words: readonly string[]): boolean => words.some((word) => haystack.includes(word))

/** The kind of a failed call. A usage limit is read before anything else: vendors send it under a 400, a 402, a 403 and a 429 alike. */
export function classifyFailure (evidence: FailureEvidence): FailureKind {
  const { status } = evidence
  const text = `${(evidence.body ?? '').slice(0, BODY_WINDOW)}\n${evidence.message ?? ''}`.toLowerCase()
  if (status === 402 || mentions(text, USAGE_LIMIT)) return 'usage-limit'
  if (status === 413 || evidence.overflow === true || mentions(text, TOO_LARGE)) return 'too-large'
  if (status === 404 || mentions(text, MODEL_UNAVAILABLE)) return 'model-unavailable'
  if (mentions(text, REFUSED)) return 'rejected'
  if (status === 401 || status === 403 || mentions(text, AUTH)) return 'auth'
  if (status === 429 || status === 529 || mentions(text, RATE_LIMIT)) return 'rate-limit'
  if (evidence.timedOut === true || status === 408 || status === 504 || mentions(text, TIMEOUT)) return 'timeout'
  if (status === undefined || status >= 500 || mentions(text, CONNECTION)) return 'connection'
  return 'rejected'
}

/** The words the person is told for each kind: fixed, so a body or a message of the vendor never reaches a page or a report. */
export const FAILURE_WORDS: Readonly<Record<FailureKind, string>> = {
  auth: 'the provider did not accept the sign-in or the key',
  'usage-limit': 'the plan or the balance behind this connection is spent',
  'rate-limit': 'the provider is asked too often or is busy',
  'too-large': 'the conversation is too long for this model',
  'model-unavailable': 'the provider does not serve this model',
  timeout: 'the provider did not answer in time',
  connection: 'the provider could not be reached',
  rejected: 'the provider refused the request'
}

/** The error a provider throws for a call that could not be answered: `unavailable`, with the kind as its reason. */
export function failureError (kind: FailureKind): OrivonError {
  return fail('unavailable', FAILURE_WORDS[kind], undefined, kind)
}

/** The kind an error carries as its reason, or undefined for any other error. */
export function failureKindOf (error: unknown): FailureKind | undefined {
  const reason = typeof error === 'object' && error !== null ? (error as { platformCode?: unknown }).platformCode : undefined
  return typeof reason === 'string' && (FAILURE_KINDS as readonly string[]).includes(reason) ? reason as FailureKind : undefined
}

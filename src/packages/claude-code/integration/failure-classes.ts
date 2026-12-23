// The kind of a failure the program passed on from its service, read from the status and the words it printed, when it gave no word of its own for it.
import type { FailureKind } from '../../../standards/llm/failure-words.js'

const USAGE_LIMIT = ['usage_limit_reached', 'usage_limit_exceeded', 'exceeded your current quota', 'credit balance is too low', 'out of credits', 'monthly spending limit', 'usage limit']
const TOO_LARGE = ['context_length_exceeded', 'request_too_large', 'prompt is too long', 'maximum context length', 'exceeds the context window', 'maximum number of tokens allowed', 'payload too large']
const MODEL_UNAVAILABLE = ['model_not_found', 'model not found', 'no such model', 'does not exist']
const AUTH = ['authentication_error', 'permission_error', 'unauthorized', 'unauthenticated']
const RATE_LIMIT = ['rate_limit', 'rate limit', 'too many requests', 'overloaded', 'capacity exceeded']
const TIMEOUT = ['timed out', 'timeout', 'etimedout', 'deadline exceeded']
const CONNECTION = ['econnrefused', 'econnreset', 'enotfound', 'epipe', 'ehostunreach', 'enetunreach', 'fetch failed', 'network', 'socket', 'terminated', 'other side closed']

const mentions = (haystack: string, words: readonly string[]): boolean => words.some((word) => haystack.includes(word))

/** A usage limit is read before anything else: it comes under more than one status. */
export function classifyFailure (evidence: { readonly status?: number, readonly message: string }): FailureKind {
  const { status } = evidence
  const text = evidence.message.toLowerCase()
  if (status === 402 || mentions(text, USAGE_LIMIT)) return 'usage-limit'
  if (status === 413 || mentions(text, TOO_LARGE)) return 'too-large'
  if (status === 404 || mentions(text, MODEL_UNAVAILABLE)) return 'model-unavailable'
  if (status === 401 || status === 403 || mentions(text, AUTH)) return 'auth'
  if (status === 429 || status === 529 || mentions(text, RATE_LIMIT)) return 'rate-limit'
  if (status === 408 || status === 504 || mentions(text, TIMEOUT)) return 'timeout'
  if (status === undefined || status >= 500 || mentions(text, CONNECTION)) return 'connection'
  return 'rejected'
}

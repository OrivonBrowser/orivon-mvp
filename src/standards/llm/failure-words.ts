// The kinds of failure of a model call and the words the person is told for each. Which evidence makes which kind is each provider's to read: it names services.
import type { OrivonError } from '../../contracts/index.js'
import { llmError } from './errors.js'

export const FAILURE_KINDS = ['auth', 'usage-limit', 'rate-limit', 'too-large', 'model-unavailable', 'timeout', 'connection', 'rejected', 'local-address'] as const
export type FailureKind = typeof FAILURE_KINDS[number]

/** The words the person is told for each kind: fixed, so a body or a message of the vendor never reaches a page or a report. */
export const FAILURE_WORDS: Readonly<Record<FailureKind, string>> = {
  auth: 'the provider did not accept the sign-in or the key',
  'usage-limit': 'the plan or the balance behind this connection is spent',
  'rate-limit': 'the provider is asked too often or is busy',
  'too-large': 'the conversation is too long for this model',
  'model-unavailable': 'the provider does not serve this model',
  timeout: 'the provider did not answer in time',
  connection: 'the provider could not be reached',
  rejected: 'the provider refused the request',
  'local-address': 'the road to the provider leads to this computer or a local network, or could not be told, so it was not used'
}

/** The error a provider throws for a call that could not be answered: `unavailable`, with the kind as its reason. */
export function failureError (kind: FailureKind): OrivonError {
  return llmError('unavailable', FAILURE_WORDS[kind], kind)
}

/** The kind an error carries as its reason, or undefined for any other error. */
export function failureKindOf (error: unknown): FailureKind | undefined {
  const reason = typeof error === 'object' && error !== null ? (error as { platformCode?: unknown }).platformCode : undefined
  return typeof reason === 'string' && (FAILURE_KINDS as readonly string[]).includes(reason) ? reason as FailureKind : undefined
}

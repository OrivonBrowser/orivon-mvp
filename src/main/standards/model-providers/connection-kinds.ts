// The kinds of connection this build speaks: for each, the address of the service, how its model list is asked for, how it is paid for, whether it
// needs a key, and which of the library's adapters talks to it. Plain data. A kind says how to reach a service; nothing else in a description is a
// vendor's word.
import type { Billing } from './model-types.js'
import { PLAN_ADDRESS } from './plan-connection.js'

export const CONNECTION_KINDS = ['openai', 'anthropic', 'gemini', 'xai', 'openrouter', 'ollama', 'openai-compatible', 'chatgpt-plan'] as const
export type ConnectionKind = typeof CONNECTION_KINDS[number]

/** The library's adapter a kind is spoken through. */
export type ApiShape = 'openai-completions' | 'openai-responses' | 'anthropic-messages'

/** How a service lists its models: each is one request and one response shape (`model-lists.ts`). */
export type ListShape = 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'ollama'

export interface KindSpec {
  /** The words the person sees for the kind. */
  readonly label: string
  readonly api: ApiShape
  /** How the service lists its models; absent when it lists none and the models are the ones this build names. */
  readonly list?: ListShape
  /** The address of a service that is only reached at one, up to its API path; undefined when the person gives it. */
  readonly address?: string
  /**
   * `required` for a hosted service, `unless-local` for a server that may be a hosted one, `optional` for a server of the person's, `sign-in` for a
   * plan that the person signs in to and holds no key for.
   */
  readonly key: 'required' | 'unless-local' | 'optional' | 'sign-in'
  /** What the person pays by: `by-address` is none for a server of this computer or a home network and per request for any other. */
  readonly billing: Billing | 'by-address'
  /** Whether the call's conversation id goes to the service as a hint to reuse its cache. */
  readonly cacheHint: boolean
}

export const KINDS: Readonly<Record<ConnectionKind, KindSpec>> = {
  openai: { label: 'OpenAI', api: 'openai-responses', list: 'openai', address: 'https://api.openai.com/v1', key: 'required', billing: 'per-request', cacheHint: true },
  anthropic: { label: 'Anthropic', api: 'anthropic-messages', list: 'anthropic', address: 'https://api.anthropic.com', key: 'required', billing: 'per-request', cacheHint: true },
  gemini: { label: 'Google Gemini', api: 'openai-completions', list: 'gemini', address: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'required', billing: 'per-request', cacheHint: false },
  xai: { label: 'xAI', api: 'openai-responses', list: 'openai', address: 'https://api.x.ai/v1', key: 'required', billing: 'per-request', cacheHint: false },
  openrouter: { label: 'OpenRouter', api: 'openai-completions', list: 'openrouter', address: 'https://openrouter.ai/api/v1', key: 'required', billing: 'per-request', cacheHint: true },
  ollama: { label: 'Ollama', api: 'openai-completions', list: 'ollama', key: 'optional', billing: 'none', cacheHint: false },
  'openai-compatible': { label: 'An OpenAI-compatible server', api: 'openai-completions', list: 'openai', key: 'unless-local', billing: 'by-address', cacheHint: true },
  'chatgpt-plan': { label: 'ChatGPT plan', api: 'openai-responses', address: PLAN_ADDRESS, key: 'sign-in', billing: 'subscription', cacheHint: true }
}

/** Whether a connection of this kind needs a key to be made. */
export function keyNeeded (kind: ConnectionKind, local: boolean): boolean {
  const { key } = KINDS[kind]
  return key === 'required' || (key === 'unless-local' && !local)
}

/**
 * Why a key cannot be used with a kind, or undefined when it can. A sign-in token that another program obtained for a person's plan looks like a key
 * and is accepted by the service, but using it from here would be using that program's sign-in: it is refused before any request is made.
 */
export function keyProblem (kind: ConnectionKind, key: string): string | undefined {
  if (kind === 'anthropic' && key.includes('sk-ant-oat')) return 'that is a sign-in token of a Claude plan, not an API key; an API key is made in the Anthropic console'
  return undefined
}

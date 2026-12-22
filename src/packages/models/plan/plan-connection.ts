// The ChatGPT plan as a connection: the one address its route is reached at, the way it is paid for, and the models offered for it. A plan
// connection's secret is its sign-in (`plan-sessions.ts`), never a key.
import type { ConnectionKind } from '../../../main/standards/model-providers/connection-kinds.js'
import { ADDED_TOKENS } from '../../../main/standards/model-providers/model-types.js'
import type { ModelEntry } from '../../../main/standards/model-providers/model-types.js'

export const PLAN_KIND = 'chatgpt-plan' as const satisfies ConnectionKind
/** Where the Responses route of the plan is, and the only address a plan connection is ever asked at. The ChatGPT backend is never used. */
export const PLAN_ADDRESS = 'https://api.openai.com/v1'
export const PLAN_NAME = 'ChatGPT plan'

/**
 * What the route adds to every call besides the request, in tokens: the prompt it writes for the tools a request offers. OpenAI states that tool
 * definitions are "injected into the system message" and "billed as input tokens" and gives no size (developers.openai.com, Function calling, "Token
 * Usage"); this browser adds no instruction of its own to a plan's request (`plan-request.ts` only moves the caller's). Taken as the hosted default,
 * which covers the largest prompt for tools any service documents; a live sign-in compares a request with the route's own count and replaces it.
 */
export const PLAN_ADDED_TOKENS = ADDED_TOKENS

/**
 * The models offered. The route serves POST /v1/responses and nothing else, so the account's list cannot be asked for; a model the account does
 * not have is answered as `model-unavailable`. Provisional until a live sign-in names the models a plan serves.
 */
export const PLAN_MODELS: readonly ModelEntry[] = [
  { id: 'gpt-5.5', name: 'GPT-5.5', contextTokens: 272_000, outputTokens: 128_000, tools: true, images: true },
  { id: 'gpt-5.4', name: 'GPT-5.4', contextTokens: 272_000, outputTokens: 128_000, tools: true, images: true },
  { id: 'gpt-5.4-mini', name: 'GPT-5.4 mini', contextTokens: 400_000, outputTokens: 128_000, tools: true, images: true }
]

// The shapes of `LLM_0_1` as a provider reads and writes them. They mirror the official module (`../official/llm-0-1.json`), never a vendor's wire format.

/**
 * The most a request that names no `maxOutputTokens` may be answered with, which is what the module's meter counts such a call at (`meter.boundDefault`;
 * `tests/model-types.test.ts` holds them equal).
 */
export const DEFAULT_OUTPUT_TOKENS = 8192

/**
 * What a service adds to every call besides the request, in tokens, and what a call that ends with no report from it is counted for besides the request's
 * own bound: the hidden prompt for tools and the overhead of the framing.
 */
export const ADDED_TOKENS = 1000

export type ModelRole = 'user' | 'assistant' | 'tool'

export interface ModelPart {
  readonly type: 'text' | 'image' | 'toolCall'
  readonly text?: string
  readonly mediaType?: string
  readonly data?: Uint8Array
  readonly id?: string
  readonly name?: string
  readonly arguments?: string
}

export interface ModelMessage {
  readonly role: ModelRole
  readonly parts: readonly ModelPart[]
  readonly toolCallId?: string
}

export interface ModelTool {
  readonly name: string
  readonly description: string
  readonly parameters: string
}

export interface ModelRequest {
  readonly model?: string
  readonly instructions?: string
  readonly input: readonly ModelMessage[]
  readonly tools?: readonly ModelTool[]
  readonly maxOutputTokens?: number
  readonly conversationId?: string
}

export interface ModelUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedInputTokens?: number
  readonly reasoningTokens?: number
}

export interface ModelItem {
  readonly type: 'text' | 'reasoning' | 'toolCall' | 'usage'
  readonly text?: string
  readonly id?: string
  readonly name?: string
  readonly arguments?: string
  readonly usage?: ModelUsage
}

export type StopReason = 'end' | 'tool' | 'length' | 'refused' | 'cancelled'

export interface ModelFinal {
  readonly stopReason: StopReason
  readonly usage: ModelUsage
}

/** One entry of `models()`. */
export interface ModelEntry {
  readonly id: string
  readonly name: string
  readonly contextTokens: number
  readonly outputTokens: number
  readonly tools: boolean
  readonly images: boolean
}

/** The reasoning efforts a model may be asked to work at, lowest first. A model lists the ones it takes; none is a model's own default. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type EffortLevel = typeof EFFORT_LEVELS[number]

export const isEffortLevel = (value: unknown): value is EffortLevel => (EFFORT_LEVELS as readonly unknown[]).includes(value)

/** How the person pays for a provider's answers. A provider that costs nothing counted (a server on the person's own machine) is `none`. */
export type Billing = 'subscription' | 'per-request' | 'none'

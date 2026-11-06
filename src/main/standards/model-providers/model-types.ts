// The shapes of `LLM_0_1` as the providers of this folder read and write them. They mirror the official module
// (`src/standards/official/llm-0-1.json`), never a vendor's wire format.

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

export type { Billing } from '../who-pays.js'

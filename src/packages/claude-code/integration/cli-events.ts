// The program's output, one JSON object a line, read for the few facts a session needs: the text it streams, the tool calls it makes, what it
// spent, how it ended and why it failed. Anything else it prints is ignored, so a field it adds later changes nothing here.
import type { FailureKind } from '../../../standards/llm/failure-words.js'
import type { StopReason } from '../../../standards/llm/model-types.js'
import { utf8 } from '../../../standards/llm/bytes.js'
import { classifyFailure } from './failure-classes.js'
import { SERVER_NAME, TOOL_PREFIX } from './limits.js'

const utf8Length = (text: string): number => utf8(text).length

export type CliEvent = Record<string, unknown>

const isRecord = (value: unknown): value is CliEvent => typeof value === 'object' && value !== null && !Array.isArray(value)
const isEmptyList = (value: unknown): boolean => Array.isArray(value) && value.length === 0
const num = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0

/** A line of output as an event, or undefined when it is not a JSON object. */
export function parseLine (line: string): CliEvent | undefined {
  if (!line.startsWith('{')) return undefined
  try {
    const parsed: unknown = JSON.parse(line)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Why the first event of a session is not what was asked for, as a fixed word: it reaches a bug report, so it names no path, account or word of the program. */
export type StartupRefusal = 'api-key-behind-login' | 'tools-not-ours' | 'slash-commands-listed' | 'server-not-connected' | 'program-changed'

/**
 * Why the first event a session prints is not what was asked for, or undefined when it is: no API key, no tools but the bridge's, no slash command and
 * no skill, the server connected. The program prints it only after it has read the first turn, so the check of commands is the backstop of
 * `--disable-slash-commands` and of the framing of every turn (`conversation.ts`): a program that lists one is ended, and what it already ran is not undone.
 */
export function startupProblem (init: CliEvent, expectedTools: ReadonlySet<string>, version: string): StartupRefusal | undefined {
  if (init['apiKeySource'] !== 'none') return 'api-key-behind-login'
  const tools = Array.isArray(init['tools']) ? init['tools'] : undefined
  if (tools === undefined || tools.length !== expectedTools.size || !tools.every((tool) => typeof tool === 'string' && expectedTools.has(tool))) return 'tools-not-ours'
  if (!isEmptyList(init['slash_commands']) || !isEmptyList(init['skills'])) return 'slash-commands-listed'
  const servers = Array.isArray(init['mcp_servers']) ? init['mcp_servers'] : []
  const server = servers.filter(isRecord).find((each) => each['name'] === SERVER_NAME)
  if (servers.length !== 1 || server?.['status'] !== 'connected') return 'server-not-connected'
  if (init['claude_code_version'] !== undefined && init['claude_code_version'] !== version) return 'program-changed'
  return undefined
}

export interface StreamedText {
  readonly kind: 'text' | 'reasoning'
  readonly text: string
  /** The place of the block in its message, or -1 when the event names none. */
  readonly index: number
}

/** The text a `stream_event` carries, when it carries any. */
export function streamedText (event: CliEvent): StreamedText | undefined {
  const inner = event['event']
  if (event['type'] !== 'stream_event' || !isRecord(inner) || inner['type'] !== 'content_block_delta' || !isRecord(inner['delta'])) return undefined
  const delta = inner['delta']
  const index = typeof inner['index'] === 'number' ? inner['index'] : -1
  if (delta['type'] === 'text_delta' && typeof delta['text'] === 'string') return { kind: 'text', text: delta['text'], index }
  if (delta['type'] === 'thinking_delta' && typeof delta['thinking'] === 'string') return { kind: 'reasoning', text: delta['thinking'], index }
  return undefined
}

/** A block of a message starting or ending as the program streams it: its place in the message and, as it starts, its kind (`text`, `thinking`, `tool_use`). */
export type StreamedBlock =
  | { readonly edge: 'start', readonly index: number, readonly kind: string }
  | { readonly edge: 'stop', readonly index: number }

/** The block a `stream_event` starts or ends, when it does either. */
export function streamedBlock (event: CliEvent): StreamedBlock | undefined {
  const inner = event['event']
  if (event['type'] !== 'stream_event' || !isRecord(inner) || typeof inner['index'] !== 'number') return undefined
  if (inner['type'] === 'content_block_stop') return { edge: 'stop', index: inner['index'] }
  const block = inner['content_block']
  return inner['type'] === 'content_block_start' && isRecord(block) && typeof block['type'] === 'string' ? { edge: 'start', index: inner['index'], kind: block['type'] } : undefined
}

/** The bytes a `stream_event` carries of what the model is writing: text, thinking or the input of a tool call, as the program prints them. */
export function streamedBytes (event: CliEvent): number {
  const inner = event['event']
  if (event['type'] !== 'stream_event' || !isRecord(inner) || inner['type'] !== 'content_block_delta' || !isRecord(inner['delta'])) return 0
  const delta = inner['delta']
  const written = delta['type'] === 'text_delta' ? delta['text'] : delta['type'] === 'thinking_delta' ? delta['thinking'] : delta['type'] === 'input_json_delta' ? delta['partial_json'] : undefined
  return typeof written === 'string' ? utf8Length(written) : 0
}

/** The tokens of thinking a `stream_event` says went by with no words: `estimated_tokens` of an empty `thinking_delta`, a count since the one before it; 0 for any other. */
export function withheldTokens (event: CliEvent): number {
  const inner = event['event']
  if (event['type'] !== 'stream_event' || !isRecord(inner) || inner['type'] !== 'content_block_delta' || !isRecord(inner['delta'])) return 0
  const delta = inner['delta']
  const estimated = delta['estimated_tokens']
  return delta['type'] === 'thinking_delta' && delta['thinking'] === '' && typeof estimated === 'number' && Number.isFinite(estimated) && estimated > 0 ? estimated : 0
}

/**
 * Whether a `stream_event` shows the model at work on something that is no item yet: a piece of thinking with no words in it (the program does not print the
 * thinking and says how long it has gone on in `estimated_tokens`), or a piece of a tool call's input, which is an item only once the call is whole.
 */
export function progressWithoutItem (event: CliEvent): boolean {
  const inner = event['event']
  if (event['type'] !== 'stream_event' || !isRecord(inner) || inner['type'] !== 'content_block_delta' || !isRecord(inner['delta'])) return false
  const delta = inner['delta']
  return delta['type'] === 'input_json_delta' || (delta['type'] === 'thinking_delta' && delta['thinking'] === '')
}

/** Why the program retried a request, as it words it: a closed list, so a report can count by it. A word it adds later is read as `unknown`. */
export const RETRY_ERRORS = ['overloaded', 'rate_limit', 'authentication_failed', 'server_error', 'cloud_credential_error', 'unknown'] as const
export type RetryError = typeof RETRY_ERRORS[number]

/**
 * The program retrying a request to its service by itself (`system` event `api_retry`, one for each attempt), or undefined for any other event. It says it is
 * waiting to try again, so it is work in progress with nothing to print; only the word for why is read, and any other field is ignored.
 */
export function apiRetry (event: CliEvent): { readonly error: RetryError } | undefined {
  if (event['type'] !== 'system' || event['subtype'] !== 'api_retry') return undefined
  return { error: RETRY_ERRORS.find((word) => word === event['error']) ?? 'unknown' }
}

/** The message a `stream_event` starts, if it starts one: its id and the count at its start, which holds every token the model reads for it. */
export function startedMessage (event: CliEvent): { readonly id: string, readonly usage: MessageUsage } | undefined {
  const inner = event['event']
  if (event['type'] !== 'stream_event' || !isRecord(inner) || inner['type'] !== 'message_start' || !isRecord(inner['message'])) return undefined
  const id = inner['message']['id']
  return typeof id === 'string' ? { id, usage: readUsage(isRecord(inner['message']['usage']) ? inner['message']['usage'] : {}) } : undefined
}

/** What a message used, as the program counts it: the input is every token the model read (fresh, written to the cache and read from it, the program's own system prompt among them). */
export interface MessageUsage {
  readonly input: number
  readonly output: number
  readonly cached: number
}

function readUsage (usage: CliEvent): MessageUsage {
  return { input: num(usage['input_tokens']) + num(usage['cache_creation_input_tokens']) + num(usage['cache_read_input_tokens']), output: num(usage['output_tokens']), cached: num(usage['cache_read_input_tokens']) }
}

/**
 * The count of a message when its stream ends: the `message_delta` event. The `assistant` event of the same message carries the count as it was when
 * its first block was written, so a message that is mostly a tool call reads far too few output tokens there (32 against 61 in the program's own run).
 */
export function finalUsage (event: CliEvent): MessageUsage | undefined {
  const inner = event['event']
  if (event['type'] !== 'stream_event' || !isRecord(inner) || inner['type'] !== 'message_delta' || !isRecord(inner['usage'])) return undefined
  return readUsage(inner['usage'])
}

/** A count never falls as a message is written, so of two readings of one message the larger of each field is the later. */
export function laterUsage (before: MessageUsage | undefined, after: MessageUsage): MessageUsage {
  return before === undefined ? after : { input: Math.max(before.input, after.input), output: Math.max(before.output, after.output), cached: Math.max(before.cached, after.cached) }
}

export interface AssistantMessage {
  readonly id: string
  readonly usage: MessageUsage
  /** The ids of this package's tools the message calls. */
  readonly toolUses: readonly string[]
  /** The text blocks of the message, whole. */
  readonly texts: readonly string[]
  /** The bytes the model wrote in the blocks it holds: text, thinking, and the name and input of each tool call. */
  readonly bytes: number
}

/** The bytes the model wrote in a block of a message. */
function blockBytes (block: CliEvent): number {
  if (block['type'] === 'text' && typeof block['text'] === 'string') return utf8Length(block['text'])
  if (block['type'] === 'thinking' && typeof block['thinking'] === 'string') return utf8Length(block['thinking'])
  if (block['type'] === 'tool_use') return utf8Length(typeof block['name'] === 'string' ? block['name'] : '') + utf8Length(JSON.stringify(block['input'] ?? {}))
  return 0
}

/** A whole message of the model, as the program prints it when the message is complete or a block of it is. */
export function assistantMessage (event: CliEvent): AssistantMessage | undefined {
  const message = event['message']
  if (event['type'] !== 'assistant' || !isRecord(message) || typeof message['id'] !== 'string') return undefined
  const usage = isRecord(message['usage']) ? message['usage'] : {}
  const blocks = Array.isArray(message['content']) ? message['content'].filter(isRecord) : []
  return {
    id: message['id'],
    usage: readUsage(usage),
    toolUses: blocks.filter((block) => block['type'] === 'tool_use' && typeof block['id'] === 'string' && typeof block['name'] === 'string' && block['name'].startsWith(TOOL_PREFIX)).map((block) => block['id'] as string),
    texts: blocks.filter((block) => block['type'] === 'text' && typeof block['text'] === 'string').map((block) => block['text'] as string),
    bytes: blocks.reduce((sum, block) => sum + blockBytes(block), 0)
  }
}

export interface CliResult {
  readonly failed: boolean
  readonly stop: StopReason
  readonly status: number | undefined
  /** The program's own word for why the service or the sign-in refused (`api_error`); empty when it prints none. */
  readonly apiError: string
  /** What the program said, kept for classifying a failure and never shown. */
  readonly said: string
  readonly usage: MessageUsage
}

/** The event that ends an answer. */
export function cliResult (event: CliEvent): CliResult | undefined {
  if (event['type'] !== 'result') return undefined
  const usage = isRecord(event['usage']) ? event['usage'] : {}
  const stop = event['stop_reason']
  const subtype = event['subtype']
  return {
    failed: event['is_error'] === true || (typeof subtype === 'string' && subtype.startsWith('error')),
    stop: stop === 'max_tokens' ? 'length' : stop === 'refusal' ? 'refused' : 'end',
    status: typeof event['api_error_status'] === 'number' ? event['api_error_status'] : undefined,
    apiError: typeof event['api_error'] === 'string' ? event['api_error'] : '',
    said: typeof event['result'] === 'string' ? event['result'] : '',
    usage: readUsage(usage)
  }
}

const SIGNED_OUT = /not logged in|please run \/login|\/login|invalid api key|oauth token has expired|authentication_error|invalid authentication|credentials/
const PLAN_SPENT = /usage limit|limit reached|out of (?:extra )?usage|hit your (?:\w+ )?limit|weekly limit|session limit|5-hour limit|credit balance|resets? at/

/** The kind of a failure from what the program said, its exit and its error output. Nothing of this text leaves the function. */
export function claudeFailureKind (evidence: { status?: number | undefined, apiError?: string | undefined, said?: string | undefined, errors?: string | undefined, timedOut?: boolean | undefined }): FailureKind {
  const text = `${evidence.said ?? ''}\n${evidence.errors ?? ''}`.toLowerCase()
  if (evidence.timedOut === true) return 'timeout'
  // The program's own word wins over the text: only `usage_limit_reached` means a plan or a spend cap, and `no_credential` means signed out.
  if (evidence.apiError === 'usage_limit_reached') return 'usage-limit'
  if (evidence.apiError === 'no_credential') return 'auth'
  if (PLAN_SPENT.test(text) && evidence.status !== 401) return 'usage-limit'
  if (evidence.status === 401 || SIGNED_OUT.test(text)) return 'auth'
  return classifyFailure({ ...(evidence.status === undefined ? {} : { status: evidence.status }), message: text })
}

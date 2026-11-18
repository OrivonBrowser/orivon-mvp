// The names and bounds of the Claude Code provider that more than one file reads. Every number is provisional: README.md's Design notes say what
// would settle each.
import type { ModelEntry } from '../model-providers/model-types.js'

/** The id of the one Claude Code connection; the shape is that of every connection's id (`model-` and twelve hex digits). */
export const CLAUDE_CODE_ID = 'model-c1a0de0c0de0'

/** The oldest Claude Code this provider starts: the version whose flags and events were measured. Read from the program at every start. */
export const MIN_CLAUDE_CODE_VERSION = '2.1.296'

/** The name the program's tools carry in its own list: the key of the bridge in the configuration it is given. */
export const BRIDGE_SERVER_NAME = 'orivon'
export const BRIDGE_TOOL_PREFIX = `mcp__${BRIDGE_SERVER_NAME}__`

/** Sessions open at once, and how long one may sit with no call before it is ended. */
export const MAX_SESSIONS = 4
export const SESSION_IDLE_MS = 10 * 60 * 1000
/** How often idle sessions are looked for. */
export const SWEEP_MS = 30 * 1000

/** After the polite signal a process has this long before it is made to stop. */
export const KILL_GRACE_MS = 2000
/** The longest `--version`, the login check and the policy check may each take. */
export const PREFLIGHT_TIMEOUT_MS = 15 * 1000
/** From starting the program to its first event. */
export const START_TIMEOUT_MS = 60 * 1000
/** After the first tool call of an answer, how long to wait for the others the program made in the same breath. */
export const TOOL_BATCH_MS = 1000

/** The longest instructions a call may carry: this provider's own bound, the same on every system. */
export const MAX_INSTRUCTIONS_CHARS = 24_000
/** The most a line of the program's output, a request of the bridge and a captured output may hold. */
export const MAX_LINE_BYTES = 8 * 1024 * 1024
export const MAX_BRIDGE_BODY_BYTES = 1_200_000
export const MAX_CAPTURE_BYTES = 64 * 1024

/** What the program's own prompt weighs in input tokens with the short system prompt every start passes: one measured run, 609, with the prompt given inline (*provisional*: a run with the file form of it settles it). The program's default prompt, about 3,500, is never used. */
export const PROGRAM_PROMPT_TOKENS = 609
/** The most tools a request may offer, which is `LLM_0_1`'s own bound (`tests/claude-usage.test.ts` holds them equal). */
export const MAX_OFFERED_TOOLS = 128
/** What the listing of one tool weighs beyond the request's own description of it: the prefix before its name, and the longer key of its schema (`inputSchema` for `parameters`). */
export const TOOL_LISTING_EXTRA = BRIDGE_TOOL_PREFIX.length + 'inputSchema'.length - 'parameters'.length
/**
 * What each call is counted for beyond its request when no report ends it (`CodeProvider.meterOverhead`): the program's prompt, and what the bridge's listing of
 * the most tools a request may offer adds to the router's count of them (their name, description and parameters, a byte for a token). The larger of the measured
 * figure and the computed one would be the second; the two are added, which is more.
 */
export const CLAUDE_METER_OVERHEAD = PROGRAM_PROMPT_TOKENS + MAX_OFFERED_TOOLS * TOOL_LISTING_EXTRA

/** How many bytes of streamed text count for one output token while a message is under way: its true count arrives when it ends. Provisional: a live run settles it (PT-S11-07-5). */
export const STREAM_BYTES_PER_TOKEN = 3

/** Used when the caller gave no instructions: the program is always given a system prompt of its own making, never its default. */
export const DEFAULT_INSTRUCTIONS = 'You are a helpful assistant.'

/** Where a login by the plan sends its requests; Orivon does not see them, and records this as the call's destination. */
export const CLAUDE_API_ORIGIN = 'https://api.anthropic.com'

/** The id of the model the program itself picks for the person's account: a request that names no model is run with it when the program lists it. */
export const DEFAULT_MODEL_ID = 'default'

/** The reasoning efforts the program takes (`--effort`) are the ones every connection may be asked for (`../model-providers/model-types.ts`). */
export { EFFORT_LEVELS } from '../model-providers/model-types.js'
export type { EffortLevel } from '../model-providers/model-types.js'

/** How long the program is given to say which models it offers, and the most of its output that is read while it does. It answers in well under a second and its whole answer is a few kilobytes. */
export const DETECT_TIMEOUT_MS = 8 * 1000
export const DETECT_MAX_BYTES = 1024 * 1024
/** How long a program that gave no list is left alone before the next listing asks it again: a listing is asked for often, and each ask is a process. A person's "Detect again" asks at once. */
export const DETECT_RETRY_MS = 5 * 60 * 1000
/** The most models, and the longest id, name, description and resolved name, that are kept of what the program lists. */
export const MAX_DETECTED_MODELS = 64
export const MAX_MODEL_ID_CHARS = 64
export const MAX_MODEL_NAME_CHARS = 64
export const MAX_MODEL_DESCRIPTION_CHARS = 240
/** What a detected model is given when the library's catalogue does not know the model it resolves to: the figures of the fallback list. */
export const DETECTED_CONTEXT_TOKENS = 200_000
export const DETECTED_OUTPUT_TOKENS = 32_000

/** The models offered when the program did not list its own (it does not take the question, or did not answer in time): its three aliases, each a family's newest. The program has no flag that caps an answer, so the output bound is the program's own. Each reads pictures: a user turn carries them as content blocks of its input, and a tool's result as image items of the bridge's reply. */
export const CLAUDE_MODELS: readonly ModelEntry[] = [
  { id: 'sonnet', name: 'Claude Sonnet', contextTokens: DETECTED_CONTEXT_TOKENS, outputTokens: DETECTED_OUTPUT_TOKENS, tools: true, images: true },
  { id: 'opus', name: 'Claude Opus', contextTokens: DETECTED_CONTEXT_TOKENS, outputTokens: DETECTED_OUTPUT_TOKENS, tools: true, images: true },
  { id: 'haiku', name: 'Claude Haiku', contextTokens: DETECTED_CONTEXT_TOKENS, outputTokens: DETECTED_OUTPUT_TOKENS, tools: true, images: true }
]

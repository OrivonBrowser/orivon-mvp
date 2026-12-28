// The names and bounds of the Claude Code provider that more than one file reads. Every number is provisional: README.md's Design notes say what
// would settle each.
import type { ModelEntry } from '../../../standards/llm/model-types.js'

/** The oldest Claude Code this provider starts: the version whose flags and events were measured. Read from the program at every start. */
export const MIN_CLAUDE_CODE_VERSION = '2.1.296'

/** The name the program's tools carry in its own list: the server the program is told of when its session starts. */
export const SERVER_NAME = 'orivon'
export const TOOL_PREFIX = `mcp__${SERVER_NAME}__`

/** The bounds of an item of `LLM_0_1`, as its module declares them. */
export const MAX_ID = 64
export const MAX_CALL_ARGUMENTS = 65_000
export const MAX_ITEM_TEXT = 16_384

/** Sessions open at once, and how long one may sit with no call before it is ended. */
export const MAX_SESSIONS = 4
/** The most sessions one caller may be answered in at once: one is always left for another caller. */
export const MAX_BUSY_PER_CALLER = MAX_SESSIONS - 1
export const SESSION_IDLE_MS = 10 * 60 * 1000
/** How often idle sessions are looked for. */
export const SWEEP_MS = 30 * 1000

/** The longest `--version` and the login check may each take. */
export const PREFLIGHT_TIMEOUT_MS = 15 * 1000
/** From starting the program to its first event. */
export const START_TIMEOUT_MS = 60 * 1000
/**
 * From a call to its first item, the checks and the start of the program included: under the browser's own wait for an item (`USE_LIMITS.streamIdleMs`), so that this package ends a slow call itself, with
 * `limit`. One the browser ends counts against the package, and after a few of those the browser passes it over for a while and asks the next provider, which may bill.
 */
export const FIRST_ITEM_MS = 50 * 1000
/** After the first tool call of an answer, how long to wait for the others the program made in the same breath. */
export const TOOL_BATCH_MS = 1000

/** The longest instructions a call may carry: this provider's own bound, the same on every system. */
export const MAX_INSTRUCTIONS_CHARS = 24_000
/** The most of a check command's output that is read. */
export const MAX_CAPTURE_CHARS = 64 * 1024

/** The most tools a request may offer, which is `LLM_0_1`'s own bound. */
export const MAX_OFFERED_TOOLS = 128

/** How many bytes of streamed text count for one output token while a message is under way: its true count arrives when it ends. Provisional: a live run settles it (PT-S11-07-5). */
export const STREAM_BYTES_PER_TOKEN = 3

/** Used when the caller gave no instructions: the program is always given a system prompt of its own making, never its default. */
export const DEFAULT_INSTRUCTIONS = 'You are a helpful assistant.'

/** The id of the model the program itself picks for the person's account: a request that names no model is run with it when the program lists it. */
export const DEFAULT_MODEL_ID = 'default'

/** The reasoning efforts the program takes (`--effort`) are the ones every connection may be asked for (`../model-providers/model-types.ts`). */
export { EFFORT_LEVELS } from '../../../standards/llm/model-types.js'
export type { EffortLevel } from '../../../standards/llm/model-types.js'

/** How long the program is given to say which models it offers, and the most of its output that is read while it does. It answers in well under a second and its whole answer is a few kilobytes. */
export const DETECT_TIMEOUT_MS = 8 * 1000
export const DETECT_MAX_CHARS = 1024 * 1024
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

/** How long a plan that is spent is left alone before it is tried again: the program states no time at which the limit lifts. */
export const USAGE_PROBE_MS = 10 * 60 * 1000

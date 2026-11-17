// The model calls an AI agent made, as a report states them: how many, by the kind of connection that answered, the model and how each ended, with
// the tokens they used. A group is a kind and a model; nothing says which agent asked, which connection, which address, or what was asked or answered.
import { NO_MODEL, UNLISTED_MODEL } from '../standards/model-providers/call-ledger.js'
import { CONNECTION_KINDS } from '../standards/model-providers/connection-kinds.js'
import { FAILURE_KINDS } from '../standards/model-providers/failure-kinds.js'

export const CLAUDE_CODE_KIND = 'claude-code'
/** The words a group names its connection by: the kinds of connection this build speaks, and the program on this computer. Any other is `other`. */
export const PROVIDER_WORDS: readonly string[] = [...CONNECTION_KINDS, CLAUDE_CODE_KIND]
/** How a call can end: the stop of the answer, a failure kind (`failure-kinds.ts`), or a request refused before it was sent. */
export const MODEL_CALL_OUTCOMES: readonly string[] = ['end', 'tool', 'length', 'refused', 'cancelled', ...FAILURE_KINDS, 'invalid']
/** The most groups a report holds; the ones with the most calls stay. */
export const MAX_MODEL_GROUPS = 12
export const OTHER = 'other'

/**
 * The kinds whose list of models is the vendor's, or the one this build names: an id they list is a public model's, and a report states it as it is, which is
 * what a maintainer acts on when a hosted model fails. The other kinds (a server of the person's: its tags and served names are theirs to choose) are stated
 * only as a public family, below.
 */
const LISTED_BY_THE_VENDOR: readonly string[] = ['openai', 'anthropic', 'gemini', 'xai', 'openrouter', 'chatgpt-plan', CLAUDE_CODE_KIND]
/** What an id of those looks like: letters, digits and a few marks, 64 at most, never an address or a mailbox. */
const VENDOR_ID = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,63}$/
/**
 * The public families of model a server of the person's may name, each with the version and the size where the family has them, and nothing else:
 * `llama3.1:8b`, `qwen2.5-coder:7b`, `mistral:7b-instruct-q4_K_M`. A tag the person made, an owner, a registry, a host or a deployment name is not among them.
 */
const PUBLIC_FAMILY = /^(?:llama|codellama|tinyllama|mistral|mixtral|gemma|codegemma|phi|qwen|qwq|deepseek-r1|deepseek-coder|deepseek|starcoder|granite|smollm|olmo|command-r|gpt-oss|nemotron|yi)\d{0,2}(?:\.\d{1,2}){0,2}(?:-(?:coder|instruct|chat|vision|math))?(?::(?:latest|(?:\d{1,3}(?:\.\d{1,2})?[bm]|mini|small|medium|large|tiny)(?:-(?:instruct|chat|text|coder))?(?:-q[2-8]_(?:0|1|k|k_s|k_m|k_l))?))?$/i
/** The words the call record writes where it has no id of a listed model, and the one this report writes where an id is not one it states. */
const FIXED_WORDS: readonly string[] = [UNLISTED_MODEL, NO_MODEL, OTHER]

export interface AgentModelCall {
  /** The kind of connection that answered (one of `PROVIDER_WORDS`), or `other`. */
  readonly provider: string
  /** The model's id as the service listed it, for a kind whose list is the vendor's; a public family for a server of the person's; else `unlisted`, `none` or `other` (`modelWord`). */
  readonly model: string
  readonly calls: number
  /** The calls that ended each way, by `MODEL_CALL_OUTCOMES`; an outcome that never happened is absent. */
  readonly outcomes: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
  /** The turns of their own signed thinking that the calls gave back to the model, by how each call ended; an outcome whose calls gave none is absent, and so is the field when none did. Never a word of the thinking. */
  readonly thinkingTurns?: Readonly<Record<string, number>>
}

const MAX_COUNT = 1_000_000_000_000
const countOf = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_COUNT, Math.max(0, Math.round(value))) : 0

/** What a group of `provider`'s calls says of the model `id`: the id itself where the kind's list is the vendor's, a public family where it is a server's, else a fixed word. */
export function modelWord (provider: unknown, id: unknown): string {
  if (typeof id !== 'string') return OTHER
  if (FIXED_WORDS.includes(id)) return id
  if (typeof provider === 'string' && LISTED_BY_THE_VENDOR.includes(provider)) return VENDOR_ID.test(id) && !id.includes('://') ? id : OTHER
  return PUBLIC_FAMILY.test(id) ? id : OTHER
}

function outcomesStated (outcomes: Readonly<Record<string, number>>): Record<string, number> {
  const kept: Record<string, number> = {}
  for (const outcome of MODEL_CALL_OUTCOMES) {
    const count = countOf(outcomes[outcome])
    if (count > 0) kept[outcome] = count
  }
  return kept
}

/** The turns given back by outcome, or none at all when no call gave any: `{}` is left out of a group, as an outcome that never happened is. */
function withThinking (group: Omit<AgentModelCall, 'thinkingTurns'>, turns: Readonly<Record<string, number>>): AgentModelCall {
  return Object.keys(turns).length === 0 ? group : { ...group, thinkingTurns: turns }
}

/** The groups restated field by field, with a provider word and a model id only of the shapes above, so a reader that knows more cannot put it in a report. */
export function modelCallsStated (groups: readonly AgentModelCall[]): AgentModelCall[] {
  const merged = new Map<string, AgentModelCall>()
  for (const group of groups) {
    const provider = PROVIDER_WORDS.includes(group.provider) ? group.provider : OTHER
    const model = modelWord(provider, group.model)
    const key = `${provider}\n${model}`
    const before = merged.get(key)
    const outcomes = outcomesStated(group.outcomes)
    const turns = outcomesStated(group.thinkingTurns ?? {})
    merged.set(key, before === undefined
      ? withThinking({ provider, model, calls: countOf(group.calls), outcomes, inputTokens: countOf(group.inputTokens), outputTokens: countOf(group.outputTokens) }, turns)
      : withThinking({
          provider,
          model,
          calls: before.calls + countOf(group.calls),
          outcomes: Object.fromEntries(MODEL_CALL_OUTCOMES.flatMap((outcome) => { const sum = (before.outcomes[outcome] ?? 0) + (outcomes[outcome] ?? 0); return sum > 0 ? [[outcome, sum]] : [] })),
          inputTokens: before.inputTokens + countOf(group.inputTokens),
          outputTokens: before.outputTokens + countOf(group.outputTokens)
        }, Object.fromEntries(MODEL_CALL_OUTCOMES.flatMap((outcome) => { const sum = (before.thinkingTurns?.[outcome] ?? 0) + (turns[outcome] ?? 0); return sum > 0 ? [[outcome, sum]] : [] }))))
  }
  return [...merged.values()].sort((a, b) => b.calls - a.calls || (a.provider + a.model < b.provider + b.model ? -1 : 1)).slice(0, MAX_MODEL_GROUPS)
}

// The model calls an AI agent made, as a report states them: how many, by the kind of connection that answered, the model's id and how each ended, with
// the tokens they used. A group is a kind and a model; nothing says which agent asked, which connection, which address, or what was asked or answered.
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

/** What a model's id looks like: letters, digits and a few marks, 64 at most, and never an address. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,63}$/

export interface AgentModelCall {
  /** The kind of connection that answered (one of `PROVIDER_WORDS`), or `other`. */
  readonly provider: string
  /** The model's id as the service listed it, or `other` when it is not shaped like one. */
  readonly model: string
  readonly calls: number
  /** The calls that ended each way, by `MODEL_CALL_OUTCOMES`; an outcome that never happened is absent. */
  readonly outcomes: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
}

const MAX_COUNT = 1_000_000_000_000
const countOf = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_COUNT, Math.max(0, Math.round(value))) : 0

export const modelWord = (id: unknown): string => typeof id === 'string' && MODEL_ID.test(id) && !id.includes('://') ? id : OTHER

function outcomesStated (outcomes: Readonly<Record<string, number>>): Record<string, number> {
  const kept: Record<string, number> = {}
  for (const outcome of MODEL_CALL_OUTCOMES) {
    const count = countOf(outcomes[outcome])
    if (count > 0) kept[outcome] = count
  }
  return kept
}

/** The groups restated field by field, with a provider word and a model id only of the shapes above, so a reader that knows more cannot put it in a report. */
export function modelCallsStated (groups: readonly AgentModelCall[]): AgentModelCall[] {
  const merged = new Map<string, AgentModelCall>()
  for (const group of groups) {
    const provider = PROVIDER_WORDS.includes(group.provider) ? group.provider : OTHER
    const model = modelWord(group.model)
    const key = `${provider}\n${model}`
    const before = merged.get(key)
    const outcomes = outcomesStated(group.outcomes)
    merged.set(key, before === undefined
      ? { provider, model, calls: countOf(group.calls), outcomes, inputTokens: countOf(group.inputTokens), outputTokens: countOf(group.outputTokens) }
      : {
          provider,
          model,
          calls: before.calls + countOf(group.calls),
          outcomes: Object.fromEntries(MODEL_CALL_OUTCOMES.flatMap((outcome) => { const sum = (before.outcomes[outcome] ?? 0) + (outcomes[outcome] ?? 0); return sum > 0 ? [[outcome, sum]] : [] })),
          inputTokens: before.inputTokens + countOf(group.inputTokens),
          outputTokens: before.outputTokens + countOf(group.outputTokens)
        })
  }
  return [...merged.values()].sort((a, b) => b.calls - a.calls || (a.provider + a.model < b.provider + b.model ? -1 : 1)).slice(0, MAX_MODEL_GROUPS)
}

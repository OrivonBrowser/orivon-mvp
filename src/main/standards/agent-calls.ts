// The model calls the AI agents made, read from the call record: grouped by the kind of connection that answered and the model, with how each ended and the
// tokens used. The record names a connection by an id of the browser's own making and a call by who asked; a group names neither, and no address.
import type { AgentModelCall } from '../diagnostics/agent-model-calls.js'
import { OTHER } from '../diagnostics/agent-model-calls.js'
import type { LedgerEntry } from './model-providers/call-ledger.js'

/** The calls whose caller is one of `callers` (the principals of the agents), grouped by the kind `kindOf` gives their connection and the model. */
export function agentModelCalls (entries: readonly LedgerEntry[], callers: ReadonlySet<string>, kindOf: (connection: string) => string | undefined): AgentModelCall[] {
  const groups = new Map<string, { provider: string, model: string, calls: number, outcomes: Record<string, number>, inputTokens: number, outputTokens: number, thinkingTurns: Record<string, number> }>()
  for (const entry of entries) {
    if (!callers.has(entry.caller)) continue
    const provider = kindOf(entry.provider) ?? OTHER
    const key = `${provider}\n${entry.model}`
    const group = groups.get(key) ?? { provider, model: entry.model, calls: 0, outcomes: {}, inputTokens: 0, outputTokens: 0, thinkingTurns: {} }
    group.calls += 1
    group.outcomes[entry.outcome] = (group.outcomes[entry.outcome] ?? 0) + 1
    group.inputTokens += entry.inputTokens
    group.outputTokens += entry.outputTokens
    if (entry.thinkingGiven !== undefined) group.thinkingTurns[entry.outcome] = (group.thinkingTurns[entry.outcome] ?? 0) + entry.thinkingGiven
    groups.set(key, group)
  }
  return [...groups.values()].map(({ thinkingTurns, ...group }) => Object.keys(thinkingTurns).length === 0 ? group : { ...group, thinkingTurns })
}

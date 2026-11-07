// The agent's block of a report: its fields and no others, so a reader that knows more cannot put it in a report. The questions the
// browser asked the person about an agent's plans and calls are counts by section, never a call, an argument or a word the agent wrote.
import { SECTIONS } from '../../standards/floors.js'
import type { AgentReading } from './diagnostics-facts.js'

/** Counts by the section of the call, for the outcomes of one kind of question. A section that never happened is absent. */
export interface AgentAskOutcomes {
  readonly accepted: Readonly<Record<string, number>>
  readonly declined: Readonly<Record<string, number>>
  readonly closed: Readonly<Record<string, number>>
}

export interface AgentAsksReading {
  /** The plan cards: an agent's plan, or a call outside the plan the person accepted. */
  readonly plan: AgentAskOutcomes
  /** The confirmations of single calls. */
  readonly confirm: AgentAskOutcomes
}

/** The outcomes of one kind of question as counts by the name of a section and nothing else: a reader that put any other key or value in its place is dropped. */
function bySection (counts: Readonly<Record<string, number>>): Record<string, number> {
  const kept: Record<string, number> = {}
  for (const section of SECTIONS) {
    const count = counts[section]
    if (typeof count === 'number' && Number.isFinite(count) && count > 0) kept[section] = count
  }
  return kept
}

const askOutcomesOf = (outcomes: AgentAskOutcomes): AgentAskOutcomes => ({ accepted: bySection(outcomes.accepted), declined: bySection(outcomes.declined), closed: bySection(outcomes.closed) })

export function agentSummary (reading: AgentReading): AgentReading {
  const { switchOn, inUse, panelOpen, lastEnd, builtIn, asks } = reading
  return {
    switchOn,
    inUse,
    panelOpen,
    lastEnd: lastEnd === null ? null : { by: lastEnd.by, calls: lastEnd.calls, secondsAgo: lastEnd.secondsAgo },
    ...(builtIn === undefined ? {} : { builtIn: { bundle: builtIn.bundle, bundleHash: builtIn.bundleHash, conversations: builtIn.conversations, storageBytes: builtIn.storageBytes } }),
    ...(asks === undefined ? {} : { asks: { plan: askOutcomesOf(asks.plan), confirm: askOutcomesOf(asks.confirm) } })
  }
}

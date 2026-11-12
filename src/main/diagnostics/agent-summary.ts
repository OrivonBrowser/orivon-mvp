// The agent's block of a report: its fields and no others, so a reader that knows more cannot put it in a report. The questions the
// browser asked the person about an agent's plans and calls are counts by section, and its model calls counts by kind, model and ending: never a call, an
// argument, an address or a word the person or the agent wrote.
import { SECTIONS } from '../../standards/floors.js'
import { modelCallsStated } from './agent-model-calls.js'
import { builtInStated } from './builtin-agent-reading.js'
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
  /** The addresses the agent composed that the person was asked about, by the kind of read (`page`, `ipfs`, `swarm`), and the calls ended with no question because the address could not be read as one. */
  readonly read?: AgentAskOutcomes & { readonly malformed?: Readonly<Record<string, number>> }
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

const READ_KINDS = ['page', 'ipfs', 'swarm'] as const

/** Counts by the kind of read and nothing else: a key that is not one of the three, and a value that is not a count above zero, is dropped. */
function byKind (counts: Readonly<Record<string, number>>): Record<string, number> {
  const kept: Record<string, number> = {}
  for (const kind of READ_KINDS) {
    const count = counts[kind]
    if (typeof count === 'number' && Number.isFinite(count) && count > 0) kept[kind] = count
  }
  return kept
}

function readAsksOf (read: NonNullable<AgentAsksReading['read']>): NonNullable<AgentAsksReading['read']> {
  return { accepted: byKind(read.accepted), declined: byKind(read.declined), closed: byKind(read.closed), ...(read.malformed === undefined ? {} : { malformed: byKind(read.malformed) }) }
}

export function agentSummary (reading: AgentReading): AgentReading {
  const { switchOn, inUse, type, panelOpen, lastEnd, modelCalls, builtIn, asks } = reading
  return {
    switchOn,
    inUse,
    ...(type === 'built-in' || type === 'installed' ? { type } : {}),
    panelOpen,
    lastEnd: lastEnd === null ? null : { by: lastEnd.by, calls: lastEnd.calls, secondsAgo: lastEnd.secondsAgo },
    ...(modelCalls === undefined ? {} : { modelCalls: modelCallsStated(modelCalls) }),
    ...(builtIn === undefined ? {} : { builtIn: builtInStated(builtIn) }),
    ...(asks === undefined ? {} : { asks: { plan: askOutcomesOf(asks.plan), confirm: askOutcomesOf(asks.confirm), ...(asks.read === undefined ? {} : { read: readAsksOf(asks.read) }) } })
  }
}

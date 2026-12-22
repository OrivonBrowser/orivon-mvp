// The agent's block of a report: its fields and no others, so a reader that knows more cannot put it in a report. The questions the
// browser asked the person about an agent's plans and calls are counts by section, and its model calls counts by kind, model and ending: never a call, an
// argument, an address or a word the person or the agent wrote. The mode each agent is in is one of four fixed words.
import { SECTIONS } from '../../standards/floors.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { AGENT_MODES, AUTO_ANSWERS, isAgentMode, MODE_ORIGINS } from '../agent-floor/modes.js'
import type { AgentMode, AutoAnswer, ModeOrigin } from '../agent-floor/modes.js'
import { modelCallsStated } from './agent-model-calls.js'
import { builtInStated } from './builtin-agent-reading.js'
import type { AgentReading } from './diagnostics-facts.js'

/** Counts by the section of the call, for the outcomes of one kind of question. A section that never happened is absent. */
export interface AgentAskOutcomes {
  readonly accepted: Readonly<Record<string, number>>
  readonly declined: Readonly<Record<string, number>>
  readonly closed: Readonly<Record<string, number>>
}

/** What a mode answered with no question, by section: the plans and calls that went on, and the calls refused. */
export interface AgentModeOutcomes {
  readonly went: Readonly<Record<string, number>>
  readonly refused: Readonly<Record<string, number>>
}

/** The mode one AI agent is in, by the id its declaration gives it. */
export interface AgentModeReading {
  readonly id: string
  readonly mode: AgentMode
}

export interface AgentAsksReading {
  /** The plan cards: an agent's plan, or a call outside the plan the person accepted. */
  readonly plan: AgentAskOutcomes
  /** The confirmations of single calls. */
  readonly confirm: AgentAskOutcomes
  /** The addresses the agent composed that the person was asked about, by the kind of read (`page`, or the scheme a module shows the address under; `other` for a scheme no module of the browser's states), and the calls ended with no question because the address could not be read as one. */
  readonly read?: AgentAskOutcomes & { readonly malformed?: Readonly<Record<string, number>>, readonly went?: Readonly<Record<string, number>> }
  /** What each mode answered itself, with no question, by section; only a mode that did. */
  readonly byMode?: Readonly<Partial<Record<AgentMode, AgentModeOutcomes>>>
  /** How many times the person changed an agent's mode, by where the change came from (`frame`: the picker in the panel's frame; `plan-card`: the press on the card that ends Plan mode). */
  readonly modeChanges?: Readonly<Partial<Record<ModeOrigin, number>>>
  /** How many times Auto answered each of the browser's other questions about an agent's call with no question: `website-read`, `confirmed-call`. */
  readonly autoAnswers?: Readonly<Partial<Record<AutoAnswer, number>>>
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

const READ_KINDS = new Set(['page', ...Object.values(OFFICIAL_MODULES).flatMap((module) => Object.values(module.functions).flatMap((fn) => fn.sends?.scheme ?? []))])

/** A word shaped like a scheme: what a module of an integration's may show its addresses under, never repeated in a report. */
const SCHEME_WORD = /^[a-z][a-z0-9+.-]{0,31}$/

/** Counts by the kind of read and nothing else: a key that is no kind, and a value that is not a count above zero, is dropped. */
function byKind (counts: Readonly<Record<string, number>>): Record<string, number> {
  const kept: Record<string, number> = {}
  for (const [word, count] of Object.entries(counts)) {
    if (!SCHEME_WORD.test(word) || !Number.isFinite(count) || count <= 0) continue
    const kind = READ_KINDS.has(word) ? word : 'other'
    kept[kind] = (kept[kind] ?? 0) + count
  }
  return kept
}

function readAsksOf (read: NonNullable<AgentAsksReading['read']>): NonNullable<AgentAsksReading['read']> {
  return { accepted: byKind(read.accepted), declined: byKind(read.declined), closed: byKind(read.closed), ...(read.malformed === undefined ? {} : { malformed: byKind(read.malformed) }), ...(read.went === undefined ? {} : { went: byKind(read.went) }) }
}

/** The modes by their four names, each with counts by section: a mode a reader invented is dropped, and a mode that answered nothing is absent. */
function byModeStated (byMode: NonNullable<AgentAsksReading['byMode']>): NonNullable<AgentAsksReading['byMode']> {
  const kept: Partial<Record<AgentMode, AgentModeOutcomes>> = {}
  for (const mode of AGENT_MODES) {
    const outcomes = byMode[mode]
    if (outcomes === undefined) continue
    const stated = { went: bySection(outcomes.went), refused: bySection(outcomes.refused) }
    if (Object.keys(stated.went).length + Object.keys(stated.refused).length > 0) kept[mode] = stated
  }
  return kept
}

/** The changes of mode by their two origins, each a count above zero: an origin a reader invented is dropped. */
function modeChangesStated (changes: NonNullable<AgentAsksReading['modeChanges']>): NonNullable<AgentAsksReading['modeChanges']> {
  const kept: Partial<Record<ModeOrigin, number>> = {}
  for (const origin of MODE_ORIGINS) {
    const count = changes[origin]
    if (typeof count === 'number' && Number.isFinite(count) && count > 0) kept[origin] = count
  }
  return kept
}

/** The questions Auto answered by their four fixed words, each a count above zero: a word a reader invented is dropped. */
function autoAnswersStated (answers: NonNullable<AgentAsksReading['autoAnswers']>): NonNullable<AgentAsksReading['autoAnswers']> {
  const kept: Partial<Record<AutoAnswer, number>> = {}
  for (const question of AUTO_ANSWERS) {
    const count = answers[question]
    if (typeof count === 'number' && Number.isFinite(count) && count > 0) kept[question] = count
  }
  return kept
}

const AGENT_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** The most agents a report states a mode for. */
export const MAX_AGENT_MODES = 16

/** Each agent's mode by its declaration id: an id that is no declaration id and a mode that is none of the four are dropped. */
function modesStated (modes: readonly AgentModeReading[]): AgentModeReading[] {
  return modes.filter((entry) => typeof entry.id === 'string' && AGENT_ID.test(entry.id) && isAgentMode(entry.mode)).slice(0, MAX_AGENT_MODES).map(({ id, mode }) => ({ id, mode }))
}

export function agentSummary (reading: AgentReading): AgentReading {
  const { switchOn, inUse, type, panelOpen, lastEnd, modelCalls, builtIn, asks, modes } = reading
  return {
    switchOn,
    inUse,
    ...(type === 'built-in' || type === 'installed' ? { type } : {}),
    panelOpen,
    lastEnd: lastEnd === null ? null : { by: lastEnd.by, calls: lastEnd.calls, secondsAgo: lastEnd.secondsAgo },
    ...(modelCalls === undefined ? {} : { modelCalls: modelCallsStated(modelCalls) }),
    ...(builtIn === undefined ? {} : { builtIn: builtInStated(builtIn) }),
    ...(modes === undefined ? {} : { modes: modesStated(modes) }),
    ...(asks === undefined ? {} : { asks: { plan: askOutcomesOf(asks.plan), confirm: askOutcomesOf(asks.confirm), ...(asks.read === undefined ? {} : { read: readAsksOf(asks.read) }), ...(asks.byMode === undefined ? {} : { byMode: byModeStated(asks.byMode) }), ...(asks.modeChanges === undefined ? {} : { modeChanges: modeChangesStated(asks.modeChanges) }), ...(asks.autoAnswers === undefined ? {} : { autoAnswers: autoAnswersStated(asks.autoAnswers) }) } })
  }
}

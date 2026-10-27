// The question put to the person when a Web3site that holds broad grants (./broad-grants.ts) is about to load from a
// server whose answer Orivon cannot check: one switch per grant, every one on, and two buttons. The words are built
// here; the panel and the tab it is drawn in come through ./ask-caller.ts, like the other `*-prompt.ts` files.
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { askCaller } from './ask-caller.js'
import { describeCapabilityGrant } from './grant-prompt-capability.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import type { DialogCaller } from './request-grant.js'
import { riskLevelOf } from './risk-scale.js'
import { capabilityRisk } from '../../standards/risk-table.js'

export interface UncheckedSourceFacts {
  /** The committed origin of the tab, shown as the panel's header line. */
  readonly origin: string
  /** What the person calls the site. */
  readonly name: string
  /** The host that serves it. */
  readonly server: string
  readonly scheme: 'https' | 'http'
  /** The broad grants the site holds and has not had confirmed: `key` is `grantKey`'s. */
  readonly grants: ReadonlyArray<{ readonly key: string, readonly capability: CapabilityKind, readonly patterns: readonly Pattern[] }>
}

/** `load` is false for Not now and for every way out; `kept` and `dropped` split the offered keys by the switches left on. */
export interface UncheckedSourceAnswer {
  readonly load: boolean
  readonly kept: readonly string[]
  readonly dropped: readonly string[]
}

const NOT_NOW = 0
const LOAD = 1

export function uncheckedSourceQuestion (facts: UncheckedSourceFacts): QuestionSpec {
  const plainHttp = facts.scheme === 'http' ? ' It loads over plain HTTP, which anyone on the network can change.' : ''
  return {
    kind: 'consent',
    origin: formatOriginForDisplay(facts.origin),
    warning: true,
    title: `${facts.name} now loads from its server`,
    message: `Orivon cannot check what ${facts.server} sends, and the server can change it at any time. ${facts.name} holds permissions you gave it while its files were checked.${plainHttp}`,
    choices: facts.grants.map(({ capability, patterns }, index) => {
      const { message, explanation } = describeCapabilityGrant(capability, patterns)
      return { id: String(index), icon: capability, message, ...(explanation === undefined ? {} : { detail: explanation }), warning: true, on: true, risk: riskLevelOf(capabilityRisk(capability, patterns)) }
    }),
    choicesNote: 'Switch off what it should not keep when it loads from the server.',
    buttons: ['Not now', 'Load from the server'],
    cancelId: NOT_NOW,
    guarded: [NOT_NOW, LOAD],
    // Load keeps the grants still switched on, so it needs two presses while one of them is high or severe: every broad grant is.
    doublePressWhenRisky: [LOAD],
    focus: NOT_NOW
  }
}

/** Asks in the calling tab's panel. Only a press of Load answers with grants; an id the question did not offer is never kept. Switch ids are positions, because the panel cuts a longer id. */
export async function askAboutUncheckedSource (caller: DialogCaller | undefined, facts: UncheckedSourceFacts, signal?: AbortSignal): Promise<UncheckedSourceAnswer> {
  const answer = await askCaller(caller, uncheckedSourceQuestion(facts), signal)
  if (answer.clicked !== true || answer.response !== LOAD) return { load: false, kept: [], dropped: [] }
  const left = new Set(answer.chosen ?? [])
  const keptIndex = (index: number): boolean => left.has(String(index))
  return {
    load: true,
    kept: facts.grants.filter((_, index) => keptIndex(index)).map(({ key }) => key),
    dropped: facts.grants.filter((_, index) => !keptIndex(index)).map(({ key }) => key)
  }
}

// The question put to the person when a Web3site that holds broad grants (./broad-grants.ts) is about to load from a
// server whose answer Orivon cannot check: one switch per grant, every one on, and two buttons. The words are built
// here; the panel and the tab it is drawn in come through ./ask-caller.ts, like the other `*-prompt.ts` files.
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { askCaller, holdCaller, watchCaller } from './ask-caller.js'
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
  /** The Ethereum node that said where the name points without proving it, when that is why nothing can check the source. */
  readonly node?: string
  /** With `node`: it names a name resolver, not an Ethereum node. */
  readonly resolver?: true
  /** With `resolver`: the resolver is of a package this browser carries, not one the person installed. */
  readonly carried?: true
  /** The broad grants the site holds and has not had confirmed: `key` is `grantKey`'s. */
  readonly grants: ReadonlyArray<{ readonly key: string, readonly capability: CapabilityKind, readonly patterns: readonly Pattern[] }>
  /** Every other grant it holds at a broad risk, given while its files were checked, and has not had confirmed: the groups of standard codes it was allowed to use. */
  readonly others?: ReadonlyArray<HeldRow>
}

/** A grant that is not a capability, as the question draws it: the words of its row and the risk the one risk table gives it. */
export interface HeldRow {
  readonly key: string
  readonly words: string
  /** A second line under the words: for a standard code, the code. */
  readonly detail?: string
  readonly risk: number
  /** The icon its row wears, the one it wore in the question that first asked for it. */
  readonly icon: string
}

/** `load` is false for Not now and for every way out; `kept` and `dropped` split the offered keys by the switches left on. */
export interface UncheckedSourceAnswer {
  readonly load: boolean
  readonly kept: readonly string[]
  readonly dropped: readonly string[]
}

const NOT_NOW = 0
const LOAD = 1

/** The question for a load whose source is a server Orivon cannot check, or for one an Ethereum node or an installed name resolver that does not prove its answers said where to find: it chose the content, so no check of the files says anything about the name. */
export function uncheckedSourceQuestion (facts: UncheckedSourceFacts): QuestionSpec {
  const source = facts.resolver === true ? 'resolver' : 'node'
  const plainHttp = facts.scheme === 'http' ? ' It loads over plain HTTP, which anyone on the network can change.' : ''
  return {
    kind: 'consent',
    origin: formatOriginForDisplay(facts.origin),
    warning: true,
    title: facts.node === undefined ? `${facts.name} now loads from its server` : `${facts.name} now loads what ${facts.node} says`,
    message: facts.node === undefined
      ? `Orivon cannot check what ${facts.server} sends, and the server can change it at any time. ${facts.name} holds permissions you gave it while its files were checked.${plainHttp}`
      : `${facts.node} is ${facts.resolver !== true ? 'an Ethereum node you use' : facts.carried === true ? 'a name resolver this browser carries' : 'a name resolver you installed'}, and it does not prove its answers, so Orivon cannot tell that what it says ${facts.name} points to is what its owner chose. ${facts.name} holds permissions you gave it while its files were checked.`,
    choices: [
      ...facts.grants.map(({ capability, patterns }, index) => {
        const { message, explanation } = describeCapabilityGrant(capability, patterns)
        return { id: String(index), icon: capability, message, ...(explanation === undefined ? {} : { detail: explanation }), warning: true, on: true, risk: riskLevelOf(capabilityRisk(capability, patterns)) }
      }),
      ...(facts.others ?? []).map(({ words, detail, risk, icon }, index) => ({ id: String(facts.grants.length + index), icon, message: words, ...(detail === undefined ? {} : { detail }), warning: true, on: true, risk: riskLevelOf(risk) }))
    ],
    choicesNote: facts.node === undefined ? 'Switch off what it should not keep when it loads from the server.' : `Switch off what it should not keep when it loads what the ${source} says.`,
    buttons: ['Not now', facts.node === undefined ? 'Load from the server' : `Load what the ${source} says`],
    cancelId: NOT_NOW,
    guarded: [NOT_NOW, LOAD],
    // Every row is broad by construction, a camera or a microphone included though the table calls those medium, so Load always takes two presses.
    doublePress: [LOAD],
    doublePressNote: `Press ${facts.node === undefined ? 'Load from the server' : `Load what the ${source} says`} twice: it keeps every permission still switched on.`,
    focus: NOT_NOW
  }
}

const NOT_LOADED: UncheckedSourceAnswer = { load: false, kept: [], dropped: [] }

/**
 * Asks in the calling tab's panel, with the tab held where it is and the question withdrawn when the tab leaves the site
 * it is about. Only a press of Load answers with grants, and only while the tab is still on that site; an id the question
 * did not offer is never kept. Switch ids are positions, because the panel cuts a longer id.
 */
export async function askAboutUncheckedSource (caller: DialogCaller | undefined, facts: UncheckedSourceFacts, signal?: AbortSignal): Promise<UncheckedSourceAnswer> {
  const release = holdCaller(caller)
  const watch = watchCaller(caller, facts.origin)
  // The page of the load this question is about may commit under it, so the watch decides what ends it, not any new page.
  const asker = caller === undefined ? undefined : { ...caller, signal: caller.signal === undefined ? watch.signal : AbortSignal.any([caller.signal, watch.signal]) }
  try {
    const answer = await askCaller(asker, uncheckedSourceQuestion(facts), signal)
    if (answer.clicked !== true || answer.response !== LOAD) return NOT_LOADED
    if (caller !== undefined && !caller.stillOn(facts.origin)) return NOT_LOADED
    const left = new Set(answer.chosen ?? [])
    const keys = [...facts.grants, ...(facts.others ?? [])].map(({ key }) => key)
    return {
      load: true,
      kept: keys.filter((_, index) => left.has(String(index))),
      dropped: keys.filter((_, index) => !left.has(String(index)))
    }
  } finally {
    watch.dispose()
    release()
  }
}

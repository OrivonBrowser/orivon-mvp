// The confirmation of one call an AI agent makes, as the spec the confirmation sheet is drawn from: the group's words as the verb, the facts of
// the call from the code's decoder (or its arguments in the shape language's words when no decoder explains it), and the agent's reason apart,
// labelled by the sheet as the agent's. Pure over the decoder it is handed.
import type { ConfirmFacts, ConfirmSpec } from '../shell/confirm-sheet/confirm-spec.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import { askerWords } from './asker-words.js'
import { factsFromLine, UNREADABLE_FACTS } from '../wallet/confirm-facts.js'
import { MAX_ROW_VALUE, MAX_ROWS } from '../shell/confirm-sheet/confirm-spec.js'
import { argumentLines } from '../../standards/call-words.js'
import { payloadOfCall } from '../../standards/decoders/call-payloads.js'
import type { CallView } from '../../standards/call-view.js'
import type { DecoderSpec } from '../../standards/module-format.js'
import type { DecodeOutcome } from '../standards/builtin-decoders.js'

export type FactsDecoder = (decoder: DecoderSpec, payload: Uint8Array) => DecodeOutcome

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)

function argumentFacts (call: CallView, args: readonly unknown[]): ConfirmFacts {
  return {
    headline: `Call ${call.fn} of ${call.title}`,
    rows: argumentLines(call.args, args).map((line) => ({ label: line.label, value: line.value, payload: true })),
    chips: []
  }
}

/** What the call states: the decoder's reading when the call has a payload it reads, else the arguments. A payload the decoder refuses is shown as unreadable. */
export function factsOfCall (call: CallView, args: readonly unknown[], decode: FactsDecoder): { readonly facts: ConfirmFacts, readonly readable: boolean } {
  const decoder = call.decoder
  const payload = decoder?.kind === 'builtin' ? payloadOfCall(decoder.id, call.fn, args) : null
  if (decoder === undefined || payload === null) {
    const facts = argumentFacts(call, args)
    // A sheet that would cut what it shows does not show the call.
    const whole = facts.rows.length <= MAX_ROWS && facts.rows.every((row) => row.value.length <= MAX_ROW_VALUE)
    return whole ? { facts, readable: true } : { facts: UNREADABLE_FACTS, readable: false }
  }
  const outcome = decode(decoder, payload)
  return outcome.ok ? { facts: factsFromLine(outcome.facts, 'sentences'), readable: true } : { facts: UNREADABLE_FACTS, readable: false }
}

export interface AgentConfirmInput {
  /** The agent's name, as the registry holds it. */
  readonly agent: string
  /** The site the agent came from; none for an agent no site offered. */
  readonly site?: string
  readonly call: CallView
  readonly args: readonly unknown[]
  /** The reason the accepted plan gave for this call; empty when it gave none. */
  readonly why: string
  readonly decode: FactsDecoder
}

export function agentConfirmSpec ({ agent, site, call, args, why, decode }: AgentConfirmInput): ConfirmSpec {
  const { facts, readable } = factsOfCall(call, args, decode)
  return {
    asker: { kind: 'internal', label: `AI agent: ${askerWords({ name: agent, ...(site === undefined ? {} : { site }) }, '')}` },
    verb: lowerFirst(call.groupWords),
    code: call.moduleCode,
    facts,
    operationScore: 'not rated',
    risk: readable ? riskLevelOf(call.risk) : 'severe',
    body: { kind: 'shell' },
    confirmLabel: 'Allow',
    agentWords: why
  }
}

// What a bug report states of this package: kinds, counts and fixed words for each connection, never a name, an address, a key or a model's id. `report` is typed here with the shape the host's
// surface has.
import type { ModelConnection } from './connection.js'
import { choiceStatusOf } from './model-choice.js'
import { stateOf } from './view.js'
import type { ViewDeps } from './view.js'

export type ReportFact = number | boolean | string
export type Report = (facts: Readonly<Record<string, ReportFact>>, detail?: string) => void

/** The most facts a report takes; past it the whole report is dropped. 16 connections of seven facts and three more stay under. */
const MAX_FACTS = 128

/** A word of a report is at most 48 characters of letters, digits, `.`, `_` and `-`. */
const word = (text: string): string => text.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 48)

export function factsOf (deps: ViewDeps & { readonly connections: readonly ModelConnection[] }, keysPersist: boolean): Record<string, ReportFact> {
  const facts: Record<string, ReportFact> = { connections: deps.connections.length, paid: deps.store.paid(), 'keys-persist': keysPersist }
  deps.connections.forEach((connection, at) => {
    const prefix = `c${String(at + 1)}.`
    const { state, reason } = stateOf(deps, connection)
    const used = deps.usage.total(connection.id)
    facts[`${prefix}kind`] = word(connection.kind)
    facts[`${prefix}billing`] = word(connection.billing)
    facts[`${prefix}state`] = connection.on ? word(reason === '' ? state : `${state}.${reason}`) : 'off'
    facts[`${prefix}models`] = connection.models.length
    facts[`${prefix}calls`] = word(Object.entries(used.outcomes).map(([outcome, count]) => `${outcome}.${String(count)}`).join('_') || 'none')
    facts[`${prefix}tokens`] = `${String(used.inputTokens)}.${String(used.outputTokens)}`
    facts[`${prefix}choice`] = word(choiceStatusOf(connection.models, connection))
  })
  // The signed thinking kept for a connection, as conversations and turns, after every connection's own facts: what tells a call that could carry it from one that could not.
  for (const [at, connection] of deps.connections.entries()) {
    const { conversations, turns } = deps.engine.thinkingHeld(connection.id)
    if (turns > 0 && Object.keys(facts).length < MAX_FACTS) facts[`c${String(at + 1)}.thinking`] = `${String(conversations)}.${String(turns)}`
  }
  return facts
}

// What a test says about a front before it drives a shell's own read: which decision the front files for every host it is asked about, and which hosts it was asked.

import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { NameDecision } from '../../../protocols/name-router.js'
import { createDecisionGate } from '../../verifier/decision-gate.js'
import { createOwnReadDecider } from '../own-read-decision.js'
import type { OwnReadDecider } from '../own-read-decision.js'

/** The session a read is made in when it names none. */
export const DEFAULT_SESSION = { name: 'default' }

/** A gate whose front decides every host it is asked for as `decision`, and the hosts it was asked for, in order. */
export function frontDeciding (decision: NameDecision): { readonly gate: ReturnType<typeof createDecisionGate>, readonly asked: string[] } {
  const asked: string[] = []
  const gate = createDecisionGate({ connect: async (_session, host) => { asked.push(host); NAME_ROUTER.record(host, decision, undefined) }, refused: () => false })
  return { gate, asked }
}

/** A decider over a front that decides every host as `decision`, for the sessions `fronted` names (every one, by default). */
export function deciderOver (decision: NameDecision, fronted: (session: object) => boolean = () => true): { readonly decider: OwnReadDecider, readonly asked: string[] } {
  const { gate, asked } = frontDeciding(decision)
  return { decider: createOwnReadDecider(gate, fronted, () => DEFAULT_SESSION), asked }
}

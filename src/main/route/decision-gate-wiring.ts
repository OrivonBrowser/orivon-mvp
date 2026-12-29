// The decision gate of `../verifier/decision-gate.ts` over what the route subsystem knows: which front a session's setting names for a host, and the
// credentials that front answers to. Tied to Electron through the session's proxy question.

import type { Session } from 'electron'
import { createDecisionGate, DECISION_WAIT_MS } from '../verifier/decision-gate.js'
import { decideByConnecting } from '../verifier/decide-by-connecting.js'
import { setDecisionGate } from '../verifier/partition-stamp.js'
import { createOwnReadDecider, setOwnReadDecider } from './own-read-decision.js'
import { proxyAnswerFor, proxySetOverran, proxySettled } from './proxy-answers.js'
import { awaitFinding, wouldRunSystemCode } from './system-code.js'

export interface DecisionGateWiring {
  /** The credentials of the front Orivon runs at `info.port` on this computer, or none. */
  readonly credentialsOfFront: (info: { readonly isProxy: boolean, readonly host: string, readonly port: number }) => { readonly username: string, readonly password: string } | undefined
  /** Whether a front noted a refusal of `host`, which no decision follows. */
  readonly refusalNoted: (host: string) => boolean
  /** Whether a front files decisions for what `session` sends: the sessions a wait for a decision is made for. */
  readonly fronted: (session: object) => boolean
  /** The session a request made with no session of its own leaves in. */
  readonly defaultSession: () => object
}

/**
 * Makes the first request of a session for a name on the integration path wait for its front's decision, which the gate asks the front for by a connection of its own,
 * and so does the shell's own read of such a name (`own-read-decision.ts`).
 */
export function installDecisionGate (wiring: DecisionGateWiring): void {
  const gate = createDecisionGate({
    connect: async (target, host) => {
      // A session on the system's config hands the host to the system's script (T90): it is asked only once it holds a config of Orivon's own.
      if (wouldRunSystemCode(target)) await awaitFinding()
      await proxySettled(target).catch(() => {})
      if (wouldRunSystemCode(target) || proxySetOverran(target)) return false
      const answer = (await proxyAnswerFor(target as Session, `https://${host}/`)).trim()
      const port = /^PROXY 127\.0\.0\.1:(\d+)$/.exec(answer)?.[1]
      const credentials = port === undefined ? undefined : wiring.credentialsOfFront({ isProxy: true, host: '127.0.0.1', port: Number(port) })
      if (port === undefined || credentials === undefined) return false
      await decideByConnecting(Number(port), credentials, host, DECISION_WAIT_MS)
      return true
    },
    refused: wiring.refusalNoted
  })
  setDecisionGate(gate)
  setOwnReadDecider(createOwnReadDecider(gate, wiring.fronted, wiring.defaultSession))
}

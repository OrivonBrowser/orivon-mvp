// A request of main's own (`net.fetch`, `Session.fetch`) raises no `login` event, so it cannot sign in to the bridge a session is set to, and the
// bridge's 407 ends it. Chromium keeps a proxy's credentials once it has them and sends them with every later request, so each session is given the
// bridge's in advance, whenever its setting is sent to it: one request to a host the bridge refuses itself, whose challenge is answered as a tab's is.
// Requests of main's own made in the session meanwhile wait (`priming-gate.ts`). Tied to Electron through the `net` and the sessions it is handed.

import type { Net, Session } from 'electron'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import type { AnswerChallenge } from '../../loader/electron/request-fetch.js'
import { BRIDGE_PRIMING_HOST } from './bridge/bridge-opener.js'
import type { PrimingGate } from './priming-gate.js'
import { bridgePrimingDelay } from './proxy-set-test-seam.js'
import type { SystemProxyConfig } from './system-follow.js'

/** How long the request may take: the bridge is on this computer, so a longer wait means it is not answering. */
const PRIMING_MS = 3_000

export interface BridgePrimingDeps {
  readonly net: Pick<Net, 'request'>
  readonly answer: AnswerChallenge
  /** Whether `config` points a session at the bridge. */
  readonly isBridge: (config: SystemProxyConfig) => boolean
  readonly gate: PrimingGate<Session>
  /** Told how each priming ended, for the report: `false` for one that failed. */
  readonly primed?: (ok: boolean) => void
}

export interface BridgePriming {
  /**
   * Runs `change`, the sending of `config` to `session`. Where `config` is the bridge's, requests of main's own made in the session wait from before the change
   * until the session has been given the bridge's sign-in, whether it is a new session, one that moved to the bridge, or one whose setting is sent again after
   * Chromium's network service restarted and forgot it. Rejects as `change` does, and a priming that fails leaves the session as it was: a tab's own sign-in still passes.
   */
  readonly around: (session: Session, config: SystemProxyConfig, change: () => Promise<void>) => Promise<void>
}

export function createBridgePriming (deps: BridgePrimingDeps): BridgePriming {
  /** Never rejects: the refusal is the answer the request asks for, and a challenge that was not answered is told to `primed` as a failure. */
  async function prime (session: Session): Promise<void> {
    let ok = false
    try {
      const response = await createRequestFetch({ net: deps.net, session, answer: deps.answer })(`http://${BRIDGE_PRIMING_HOST}/`, { signal: AbortSignal.timeout(PRIMING_MS) })
      ok = response.status !== 407
      await response.body?.cancel()
    } catch {
      // Counted below: nothing else is to be done with a failure.
    }
    deps.primed?.(ok)
  }

  return {
    around: async (session, config, change) => {
      if (!deps.isBridge(config)) {
        await change()
        return
      }
      const leave = deps.gate.enter(session)
      const slowed = bridgePrimingDelay()
      try {
        await change()
        await slowed?.()
        await prime(session)
      } finally {
        leave()
      }
    }
  }
}

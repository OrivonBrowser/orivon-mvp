// A request of main's own (`net.fetch`, `Session.fetch`) raises no `login` event, so it cannot sign in to the bridge a session is set to, and the
// bridge's 407 ends it. Chromium keeps a proxy's credentials once it has them and sends them with every later request, so each session is given the
// bridge's in advance, as it is set to the bridge: one request to a host the bridge refuses itself, whose challenge is answered as a tab's is.
// Tied to Electron through the `net` and the sessions it is handed.

import type { Net, Session } from 'electron'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import type { AnswerChallenge } from '../../loader/electron/request-fetch.js'
import { BRIDGE_PRIMING_HOST } from './bridge/bridge-opener.js'

/** How long the request may take: the bridge is on this computer, so a longer wait means it is not answering. */
const PRIMING_MS = 3_000

/** Gives `session` the bridge's sign-in. Never rejects: a request that fails leaves the session as it was, which a tab's own sign-in still passes. */
export function createBridgePrimer (net: Pick<Net, 'request'>, answer: AnswerChallenge): (session: Session) => Promise<void> {
  return async (session) => {
    try {
      const response = await createRequestFetch({ net, session, answer })(`http://${BRIDGE_PRIMING_HOST}/`, { signal: AbortSignal.timeout(PRIMING_MS) })
      await response.body?.cancel()
    } catch {
      // The refusal is the answer it asks for; nothing else is to be done with a failure.
    }
  }
}

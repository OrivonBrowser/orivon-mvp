// The hold on a new session as Electron sees it (startup-hold.ts is the rule): from `session-created`, a handler ahead of every
// other on the session makes each request wait until the session's first change of proxy has ended. A session that sets a proxy
// of its own is its maker's to hold and is let go. A session that registers its own request listener, which a second would
// replace (`../sessions/README.md`), waits on `holdUntilSessionSet` in that listener. Tied to Electron through the sessions it is
// handed.

import type { Session } from 'electron'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { hasOwnProxy } from './own-proxy.js'
import { primingGate } from './priming-gate.js'
import { onProxySetEnd } from './proxy-answers.js'
import { createStartupHold } from './startup-hold.js'

/** Ahead of every other `onBeforeRequest` handler, so none of theirs runs for a request that is waiting. */
const HOLD_ORDER = Number.MIN_SAFE_INTEGER
/** The requests that reach DNS or a proxy. */
const NETWORK_REQUESTS = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }

const hold = createStartupHold<object>({
  install: (target, gate) => webRequestOwnerFor(target as Session).onBeforeRequest(HOLD_ORDER, NETWORK_REQUESTS, () => true, async (details, current) => {
    try {
      await gate()
    } catch {
      // Refused, never sent: a session with no setting of Orivon's must not carry a request to the computer's own.
      return { cancel: true }
    }
    // The first setting may be the bridge, whose sign-in is being given to the session as the hold lets go: a request of main's own waits for that too, since it was composed before the gate was put on the session.
    await primingGate.whenOpen(target as Session, details)
    return current
  })
})

onProxySetEnd((target, ok) => {
  if (ok) hold.applied(target)
  else hold.failed(target, new Error('the first change of the session\'s proxy failed'))
})

/** Call in the turn a session is made: its requests wait for its first change of proxy. Once per session. */
export function holdNewSession (made: Session): void {
  hold.begin(made)
  // The maker marks a session that sets a proxy of its own in the turn it makes it (`own-proxy.ts`), and holds its requests itself.
  queueMicrotask(() => { if (hasOwnProxy(made)) hold.applied(made) })
}

/** Resolves when `target` may carry a request; rejects while its first change of proxy failed. At once for a session that is not held. */
export async function holdUntilSessionSet (target: object): Promise<void> {
  await hold.wait(target)
}

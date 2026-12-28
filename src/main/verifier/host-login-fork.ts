// The one answer of the verifier host's sign-ins, and what its fork takes for it. The route subsystem installs the credentials once its fronts exist
// and gives the application's `login` listener `HOST_LOGIN.answer`; the verifier subsystem spreads `HOST_LOGIN_FORK` into the host's fork spec. Tied to Electron (a utility process).

import type { UtilityProcess } from 'electron'
import type { RouteChallengeSource } from '../route/lookup-session.js'
import { ownRequestsTunnelled } from '../route/own-requests.js'
import { createHostLogin } from './host-login.js'

let credentials: RouteChallengeSource = () => undefined

/** Called once at start by whoever owns the fronts: answers the challenge of the front the host's requests are pointed at, and of no other. Until then every challenge is cancelled. */
export function setHostLoginCredentials (next: RouteChallengeSource): void {
  credentials = next
}

export const HOST_LOGIN = createHostLogin((info) => credentials(info), () => !ownRequestsTunnelled())

/** What `hostForker` is given besides its own spec for the verifier host: its requests' sign-ins are raised in main, and each process it starts is noted for `HOST_LOGIN`. */
export const HOST_LOGIN_FORK = { respondToAuthRequestsFromMainProcess: true, onFork: (child: UtilityProcess): void => { HOST_LOGIN.forked(child) } } as const

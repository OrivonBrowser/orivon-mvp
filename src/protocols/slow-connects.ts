// How long Node tries one address of a name before the next, set by every
// process that connects with Node's own sockets (main, the verifier host, a
// local node's host and the Nym tunnel's). Node's own 250 ms gives up on each
// address of a slow line in turn, and only the last one is waited for: a name
// with an address this computer cannot reach at all, IPv6 where there is none,
// then fails as a whole on a line more than 250 ms away.

import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'

export const CONNECT_ATTEMPT_MS = 2_500

export function waitForSlowConnects (): void {
  setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS)
}

// Tied to Electron through each session's web request owner.

import type { Session } from 'electron'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { OpenRequests } from './open-requests.js'
import { targetsVerifiedHost, verifiedHostFilter } from './partition-stamp.js'

export function watchOpenRequests (target: Session, open: OpenRequests<Session>): void {
  const owner = webRequestOwnerFor(target)
  const filter = verifiedHostFilter()
  // From its first bytes: a request still waiting for an answer was counted as a use when it was made.
  owner.onResponseStarted(filter, targetsVerifiedHost, (details) => { open.started(target, details.id) })
  owner.onCompleted(filter, targetsVerifiedHost, (details) => { open.ended(target, details.id) })
  owner.onErrorOccurred(filter, targetsVerifiedHost, (details) => { open.ended(target, details.id) })
}

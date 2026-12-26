// Tied to Electron through each session's web request owner.

import type { Session } from 'electron'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { OpenRequests } from './open-requests.js'
import { answeredElsewhere, targetsVerifiedHost, verifiedHostFilter } from './partition-stamp.js'
import type { AskRouteOf } from './session-decision.js'

const open = new OpenRequests<Session>()

/** Whether any watched session still has a request being answered. */
export const answeringRequests = (): boolean => open.any()

export function watchOpenRequests (target: Session, askRouteOf: AskRouteOf<Session>): void {
  const owner = webRequestOwnerFor(target)
  const filter = verifiedHostFilter()
  // From its first bytes: a request still waiting for an answer was counted as a use when it was made. One a third party's server answers holds nothing.
  owner.onResponseStarted(filter, targetsVerifiedHost, (details) => { if (!answeredElsewhere(target, askRouteOf, details.url)) open.started(target, details.id) })
  // Whatever the host is by then: the table changes while a request is answered, and one whose end is not heard would hold the host for good.
  const any = (): boolean => true
  owner.onCompleted(filter, any, (details) => { open.ended(target, details.id) })
  owner.onErrorOccurred(filter, any, (details) => { open.ended(target, details.id) })
}

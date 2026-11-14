// What the front that carries a session decided for a host. One mapping from a session to the route its front files decisions under, read by the certificate check
// and by the partition stamp, so neither asks the tunnel a session is pointed through. Electron-free.

import type { DecisionRoute, HostAnswer, NameDecision, NameRouter } from '../../protocols/name-router.js'

/**
 * The route the front that carries `Session`'s requests asks the name chain on, which is where it files the decision of every host (`../route/route-hub.ts`'s
 * `askRouteOfIdentity`, asked through the route controller); undefined for a session whose front files none.
 */
export type AskRouteOf<Session> = (session: Session) => { readonly route: DecisionRoute } | undefined

/**
 * The decision the front on `session`'s own route recorded for `host` and which has not expired, read as a use that keeps it standing (`NameRouter.touch`); undefined when none did, when the session's front files none, and for a spelling no front
 * carries. The router reads a trailing dot or an empty label as the domain it hides, so `x.eth.` would otherwise take the decision of `x.eth`, but every front refuses that spelling: it
 * reaches a server only through a lookup of its own, which no decision speaks for.
 */
export function decisionOnSession<Session> (router: Pick<NameRouter, 'touch'>, askRouteOf: AskRouteOf<Session>, session: Session, host: string): NameDecision | undefined {
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return undefined
  const asks = askRouteOf(session)
  return asks === undefined ? undefined : router.touch(host, asks.route)
}

/**
 * What the front on `session`'s own route decided for `host`, and the rows that gave it when it was an address, read without renewing the decision: the answer a page that
 * `host` serves is loaded under, to keep for as long as the page shows. Undefined when the session's front files no decision, and for a spelling no front carries.
 */
export function answerOnSession<Session> (router: Pick<NameRouter, 'answerOf'>, askRouteOf: AskRouteOf<Session>, session: Session, host: string): HostAnswer | undefined {
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return undefined
  const asks = askRouteOf(session)
  return asks === undefined ? undefined : router.answerOf(host, asks.route)
}

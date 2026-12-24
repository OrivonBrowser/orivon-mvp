// The session the lookups made about a routed app, or a website open through the proxy, go through: the ones the
// browser makes for it from main (a tab's icon from another host, the Web3 Score provider), which would otherwise
// leave from the default session. Main supplies the answer once; a caller asks per lookup, so an app switched on or off
// is followed at once. A request made from main has no web contents, and the application's `login` event is not raised
// for one: the request answers the front's proxy challenge itself, through `answerRouteChallenge`.

import type { Session } from 'electron'
import type { AnswerChallenge, ProxyChallenge } from '../../loader/electron/request-fetch.js'
import { wayOfRead } from './read-way.js'
import type { ReadWay } from './read-way.js'
import type { TunnelKind } from './route-state.js'

type LookupSessionSource = (origin: string, way?: ReadWay) => Promise<Session | undefined>

/** The three places a lookup's session is looked for (`lookupSessionsOver`). */
interface LookupSessions {
  /** The session of the profile of `kind`, or of the tunnel tabs show `origin` through when none is said; undefined for none. */
  readonly inTunnel: (origin: string, kind?: TunnelKind) => Session | undefined
  /** The session of the route `origin` has of its own. */
  readonly routed: (origin: string) => Promise<Session | undefined>
  /** The temporary routed session that shows `origin`. */
  readonly temporary: (origin: string) => Session | undefined
}

/** A site a tab with a tunnel choice shows is looked up about through that tunnel's profile, ahead of the site's own entry: the page leaves by it. What a page in no tunnel asks (`own`) has the site's own route and no other tab's. */
export function lookupSessionsOver ({ inTunnel, routed, temporary }: LookupSessions): LookupSessionSource {
  return async (origin, way) => way === 'own' ? await routed(origin) : inTunnel(origin, way) ?? await routed(origin) ?? temporary(origin)
}

let source: LookupSessionSource | undefined

/** Called once at start by whoever owns the routes. */
export function setLookupSessionSource (next: LookupSessionSource): void {
  source = next
}

/** The session to ask through for a lookup about `origin`'s app, or about a site a temporary routed tab shows: undefined when neither is routed and the lookup goes the ordinary way. A rejection means the app is routed and its route could not be set up, and the lookup does not happen. `asked` is how the page that asks leaves, when a page does: by a tunnel or by the site's own way, whatever tabs show. */
export async function lookupSessionFor (origin: string, asked?: ReadWay): Promise<Session | undefined> {
  const way = asked ?? wayOfRead(origin)
  // Before the routes run nothing can carry it.
  if (source === undefined && way !== undefined && way !== 'own') throw new Error('the tunnel is not available yet')
  return await source?.(origin, way)
}

/** What a proxy challenge from an app's front is answered with, or undefined when the challenge is not from one. */
export type RouteChallengeSource = (info: { readonly isProxy: boolean, readonly host: string, readonly port: number }) => { readonly username: string, readonly password: string } | undefined

let challenge: RouteChallengeSource | undefined

/** Called once at start by whoever owns the routes. */
export function setRouteChallengeSource (next: RouteChallengeSource): void {
  challenge = next
}

/** Answers a challenge of a proxy that is none of Orivon's fronts: with what the person gave for that very proxy, or with nothing, which cancels it. */
type ProxySignInSource = (info: ProxyChallenge, callback: Parameters<AnswerChallenge>[1], request: { readonly url: string }) => void
let systemProxy: ProxySignInSource | undefined

/** Called once at start by whoever asks the person. */
export function setProxySignInSource (next: ProxySignInSource): void {
  systemProxy = next
}

function answerWith (source: RouteChallengeSource | undefined, info: ProxyChallenge, callback: Parameters<AnswerChallenge>[1], request: Parameters<AnswerChallenge>[2] | undefined): void {
  const credentials = source?.(info)
  if (credentials !== undefined) callback(credentials.username, credentials.password)
  else if (info.isProxy && request !== undefined && systemProxy !== undefined) systemProxy(info, callback, request)
  else callback()
}

/** For a `login` listener on a request made from main: signs in to an app's front, and to the system's proxy with what the person gave for it when `request` says what asks. */
export function answerRouteChallenge (info: ProxyChallenge, callback: Parameters<AnswerChallenge>[1], request?: Parameters<AnswerChallenge>[2]): void {
  answerWith(challenge, info, callback, request)
}

/** For a `login` listener on a request made from main in a session that no front carries: signs in where `source` answers (the name relay's listener), and to the system's proxy. */
export function answerChallengeOnly (source: () => RouteChallengeSource | undefined): AnswerChallenge {
  return (info, callback, request) => { answerWith(source(), info, callback, request) }
}

/**
 * Where Orivon's lookups about a website that is not routed go while the whole browser is on the tunnel: a session on the
 * system's proxy, because the default session is then the tunnel's. Undefined while the browser-wide setting is off, when
 * the default session is the ordinary one.
 */
type DirectLookupSource = () => Session | undefined

let direct: DirectLookupSource | undefined

/** Called once at start by whoever owns the routes. */
export function setDirectLookupSource (next: DirectLookupSource): void {
  direct = next
}

/** The session an unrouted website's lookup is made in, or undefined for the default session. */
export function directLookupSession (): Session | undefined {
  return direct?.()
}

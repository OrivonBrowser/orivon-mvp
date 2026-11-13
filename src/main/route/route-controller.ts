// What routing an app does to Chromium, Electron-free over the parts it drives: point each of the app's sessions at its
// front (never at `direct`), keep UDP off the network with the WebRTC policy on every web contents in them, close what
// the app held open when its route is switched, and answer the proxy challenge of its fronts, of the name relay's listener and of the name relay's pinned endpoints, for those alone.

import type { Session, WebContents } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { askRouteOfSession } from './ask-route.js'
import { SHARED_ORIGIN, type FrontAskRoute, type RouteChangeCause, type RouteHub } from './route-hub.js'
import { trackProxySet } from './proxy-answers.js'
import type { TunnelKind } from './route-state.js'
import { pinnedCredentials } from './name-relay/pinned-endpoint.js'
import { createFetchSessions } from './fetch-sessions.js'
import { createRelayConfinement } from './relay-confinement.js'
import type { NameRelayLink } from './name-relay/relay-link.js'
import { CONFINED_BYPASS, createAppRequests } from './app-requests.js'
import { countKinds, createSystemFollow, type FollowKind } from './system-follow.js'
import { within } from './within.js'

export type RouteSession = Pick<Session, 'setProxy' | 'closeAllConnections'>
/** What a proxy is set to: Electron's own shape. */
export type RouteProxyConfig = Parameters<RouteSession['setProxy']>[0]
/** `session` is compared by identity with the sessions prepared here, so it is only an object. */
export type RouteContents = Pick<WebContents, 'isDestroyed' | 'setWebRTCIPHandlingPolicy' | 'reload' | 'getType' | 'getURL'> & { readonly session: object }

/** The `login` event's parts that matter here, so a fake can drive it. */
export type RouteLoginListener = (
  event: { readonly preventDefault: () => void },
  info: { readonly isProxy: boolean, readonly host: string, readonly port: number },
  callback: (username?: string, password?: string) => void
) => void

export interface RouteControllerDeps {
  readonly hub: RouteHub
  readonly broker: () => Pick<Broker, 'dropOrigin'> | undefined
  readonly sessionFor: (partition: string) => RouteSession
  /** The partition the pages an app shows inside itself run in. */
  readonly embedPartition: (origin: string) => string
  readonly allContents: () => readonly RouteContents[]
  readonly onContentsCreated: (listener: (contents: RouteContents) => void) => void
  /** The listener must run before the sheet that asks the person about a proxy's challenge. */
  readonly onLogin: (listener: RouteLoginListener) => void
  /** Whether `origin` is an installed app, which has an embed session and reloads on a switch; any other origin is a website. Every origin is an app when this is left out. */
  readonly isApp?: (origin: string) => boolean
  /** How long one call into a session or the broker may take before the switch goes on without it. */
  readonly callTimeoutMs?: number
  /** The default session, which the shared tunnel identity always covers and the lookups about a website that follows the default go through. */
  readonly defaultSession?: () => RouteSession
  /** The host rules the sessions of the shared identity reach without the proxy besides this machine: the names the verifier answers for. */
  readonly sharedBypass?: () => string
  /** The host rules every session pointed at a front, and the requests made with no session, reach without it: the root-dot spelling of the names the verifier answers for, which the resolver rules refuse. */
  readonly rootDotBypass?: () => string
  /** Points the requests made with no session (a utility process's `net`, the runtime's own) at a proxy. */
  readonly setAppProxy?: (config: RouteProxyConfig) => Promise<void>
  /** Whether the session set its own proxy and answers for what it lets through, so the shared identity leaves it alone. */
  readonly ownProxy?: (session: RouteSession) => boolean
  /** The session that follows the system's proxy (one of the sessions `ownProxy` names): it is not held, it sends as the system does. */
  readonly followsSystem?: (session: RouteSession) => boolean
  /** The proxy rule that reaches nothing: a listener on this computer that Orivon holds and that accepts and closes. A port nothing is expected to answer on when left out. */
  readonly deadEnd?: () => string
  /** What a session that follows the system is set to, answered from memory: `{ mode: 'system' }` when left out. */
  readonly systemConfig?: () => RouteProxyConfig
  /** The composed script `systemConfig` answers with while the mirror holds one: the requests with no session take it too, and a session on it is told apart from one on a copy. */
  readonly composedConfig?: () => RouteProxyConfig | undefined
  /** The bridge's side of following the computer: whether a config points a session at it, whichever port it had, and how a session set to it is given its sign-in in advance (`system-follow.ts`, `around`). */
  readonly bridge?: { readonly is: (config: RouteProxyConfig) => boolean, readonly around: (session: RouteSession, config: RouteProxyConfig, change: () => Promise<void>) => Promise<void> }
  /** The proxy the start itself names: what the requests made with no session are pointed at where no composed script is held, in place of the system's proxy, which a start that names one outranks. */
  readonly startProxy?: RouteProxyConfig
  /** The name relay while one runs: its config, while it has one, is what a session that follows the system is set to instead of `systemConfig`'s, and its listener's proxy challenge is answered. A pinned endpoint's challenge is answered whether or not a relay runs. */
  readonly relay?: () => NameRelayLink | undefined
  readonly nameFront?: NameRelayLink['credentials']
  /** Answers the proxy challenge of the bridge's port, and of no other. */
  readonly bridgeFront?: NameRelayLink['credentials']
}

export interface PrepareOptions {
  /** False for a session whose pages confine WebRTC themselves, so it is neither set nor restored here. */
  readonly webrtc?: boolean
  /** Host rules the session reaches without the proxy, besides this machine: the names Orivon's own verifier answers for, in a website's session. */
  readonly bypass?: string
}

export interface RouteController {
  /** What the front a proxy challenge came from expects, or undefined when it came from anything else. */
  challengeCredentials: (info: { readonly isProxy: boolean, readonly host: string, readonly port: number }) => { readonly username: string, readonly password: string } | undefined
  /** Points `session` at the app's front when the app is routed (waiting for it), and back at the system's proxy when it no longer is. */
  prepare: (origin: string, session: RouteSession, options?: PrepareOptions) => Promise<void>
  /** An app's served session has appeared: prepares it and the app's embed session. */
  appSessionRegistered: (origin: string, session: RouteSession) => Promise<void>
  /** A website's session of its own: pointed at its front while the website is routed (waiting for it), at the system's proxy while it is not. `bypass` is the host rules it reaches directly besides this machine. */
  prepareSite: (origin: string, session: RouteSession, bypass: string) => Promise<void>
  /** A rule that reaches nothing, for a website's session that could not be pointed: a request there fails, it is never sent direct. */
  confineSite: (session: RouteSession) => Promise<void>
  /** A session in memory pointed at the app's front, for the lookups made about a routed app; undefined when the app is not routed. */
  fetchSessionFor: (origin: string) => Promise<RouteSession | undefined>
  /** The app is gone (forgotten): its sessions are no longer followed, and its lookup session is made anew if it is routed again. Call after its route was switched off. */
  forget: (origin: string) => void
  /** Points a session that belongs to no app at a front of its own, and puts the WebRTC policy on every web contents that opens in it. */
  prepareTemporary: (session: RouteSession, front: TemporaryFront, kind: TunnelKind) => Promise<void>
  /** The session is gone: its front's challenge is no longer answered. */
  releaseTemporary: (session: RouteSession, front: TemporaryFront) => void
  /**
   * A session was created: while the browser-wide setting is on it is stopped at once (a rule that reaches nothing) and then
   * pointed at the shared front, unless whoever made it claims it, by preparing it for an origin or by setting a proxy of its own.
   * While the setting is off it is only remembered, so that turning the setting on reaches it.
   */
  adopt: (session: RouteSession) => void
  /**
   * How a request in the session leaves: the tunnel of the front it is pointed at; `held` when it is stopped on the rule that
   * reaches nothing or answers for a proxy of its own (it cannot leave this computer unproxied, and carries nothing to a tunnel
   * either); undefined for a session that is not pointed at anything, whose requests follow the system.
   */
  tunnelOf: (session: object) => TunnelKind | 'held' | undefined
  /** The route the front that carries `session` asks the name chain on, which the certificate check reads a host's decision under (`ask-route.ts`); never `tunnelOf`. */
  askRouteOf: (session: object) => FrontAskRoute | undefined
  /** `systemConfig` now answers differently: every session that follows the system is set to it, except one on a front or the dead end, which takes it when it leaves. Resolves when the sets ended, with whether every one did so cleanly; the next call sets again a session that did not. */
  systemChanged: () => Promise<boolean>
  /** The requests made with no session are set again to what they were last set to: a network service that starts anew starts them on the launch's own proxy. */
  resendAppRequests: () => Promise<void>
  /** Whether `session` is set to the composed script now: the name front carries every name on the integration path it sends. */
  composedOn: (session: object) => boolean
  /** Whether `session` was last set to the bridge: a connection of its that fails is the bridge's to explain. */
  onBridge: (session: object) => boolean
  /** How many of the sessions that follow the system are set to each kind of config, for the report. */
  sessionKinds: () => Readonly<Record<FollowKind, number>>
  /** A session that sets a proxy of its own and follows `systemConfig` all the time is set to it now and at every `systemChanged`, and never pointed at a front. */
  mirrorSystem: (session: RouteSession) => Promise<void>
  /** Points the shared identity once at start: its sessions, and the requests made with no session. Nothing while the browser-wide setting is off. */
  startShared: () => void
  /** The name relay started or stopped: the pages of the sessions that follow the system take the WebRTC policy that keeps UDP off this computer's address while the relay's config is theirs, and lose it when it is not. */
  relayChanged: () => void
  /** The relay started: the http(s) pages of the sessions it holds are loaded again, so a peer connection or a worker made before it started does not keep this computer's address. */
  reloadRelayed: () => void
  /** Resolves when the switches heard so far have been applied. */
  settled: () => Promise<void>
  /** Resolves when the shared identity's changes have been applied: what Orivon's own requests wait for, not one app's switch. */
  sharedSettled: () => Promise<void>
}

/** What the controller needs of a front that is not an app's: where it listens and what it expects. */
export interface TemporaryFront {
  readonly port: number
  readonly username: string
  readonly secret: string
}

const CONFINED = 'disable_non_proxied_udp'
/** The rule that reaches nothing when no listener of Orivon's own is supplied: a port nothing is expected to answer on. */
export const UNREACHABLE_PROXY = 'http://127.0.0.1:9'
/** A call that never returns would hold the app's later switches behind it. */
const SESSION_CALL_MS = 10_000
/**
 * What Chromium may reach without the proxy: this machine and nothing else. `<-loopback>` takes away the bypass it
 * applies to its own accord, which covers link-local addresses (169.254.0.0/16, fe80::/10) as well as loopback, and
 * the rest puts back only what the app's own loopback pages (a served port, a `*.localhost` name) need.
 */
const ROUTED_BYPASS = '<-loopback>;localhost;*.localhost;127.0.0.1/8;[::1]'
export { CONFINED_BYPASS }
/** `pointedAt`'s value for a session held on the unreachable proxy: no front has this port. */
const CONFINED_FRONT = 0

/** Sets the proxy of `session` and tracks the change (`proxy-answers.ts`): the answers it gave about which proxy carries a URL are forgotten, the session counts as changing until the call ends, however long `callMs` was waited for it, and it counts as on the system's code or not by `config`. */
async function setProxyOf (session: RouteSession, config: RouteProxyConfig, callMs: number): Promise<void> {
  await trackProxySet(session, async () => { await session.setProxy(config) }, callMs, config)
}

export function createRouteController (deps: RouteControllerDeps): RouteController {
  const { hub } = deps
  const callMs = deps.callTimeoutMs ?? SESSION_CALL_MS
  /** Every session prepared for an app, and whether its pages are the controller's to confine. */
  const known = new Map<string, Map<RouteSession, boolean>>()
  /** The front each session points at now. */
  const pointedAt = new Map<RouteSession, number>()
  /** The tunnel that front leaves by, or `held` for a session stopped on the rule that reaches nothing. */
  const pointedVia = new Map<RouteSession, TunnelKind | 'held'>()
  const unpoint = (session: RouteSession): void => { pointedAt.delete(session); pointedVia.delete(session) }
  /** Web contents given the policy here, which are the only ones restored. */
  const confined = new WeakSet<RouteContents>()
  /** The host rules a session reaches directly besides this machine. */
  const bypasses = new Map<RouteSession, string>()
  const isApp = deps.isApp ?? (() => true)
  /** The rule that reaches nothing: known at once, so that a session is stopped in the very turn it is made or switched on. */
  const unreachable = (): string => deps.deadEnd?.() ?? UNREACHABLE_PROXY
  /** The sessions of temporary routed tabs, and the credentials their fronts expect, by port. */
  const temporarySessions = new Set<object>()
  const temporaryFronts = new Map<number, TemporaryFront>()
  /** One app's switches run in order, and never behind another app's. */
  const queues = new Map<string, Promise<void>>()

  const sessionsOf = (origin: string): Map<RouteSession, boolean> => {
    let sessions = known.get(origin)
    if (sessions === undefined) { sessions = new Map(); known.set(origin, sessions) }
    return sessions
  }
  /** The sessions of every origin that is not routed: the ones that follow the system. */
  const following = (): RouteSession[] => [...known].filter(([origin]) => !hub.isRouted(origin)).flatMap(([, sessions]) => [...sessions.keys()])
  const contentsIn = (origin: string, onlyManaged: boolean): RouteContents[] => {
    const wanted = [...sessionsOf(origin)].filter(([, webrtc]) => webrtc || !onlyManaged).map(([session]) => session)
    return deps.allContents().filter((contents) => !contents.isDestroyed() && wanted.some((session) => session === contents.session))
  }
  const enqueue = (origin: string, work: () => Promise<void>): void => {
    const next: Promise<void> = (queues.get(origin) ?? Promise.resolve()).then(work)
      .catch((error: unknown) => { console.error('[route] could not apply a change of route:', error) })
      .finally(() => { if (queues.get(origin) === next) queues.delete(origin) })
    queues.set(origin, next)
  }

  /** Whether pages in `session` are held to the proxy because it follows the system, is not on a front or the dead end, and the name relay has the config it is set to. A session whose pages confine WebRTC themselves is not the controller's. */
  const onRelay = (session: object): boolean => {
    if (deps.relay?.()?.config() === undefined) return false
    if (pointedAt.has(session as RouteSession) || temporarySessions.has(session) || deps.ownProxy?.(session as RouteSession) === true) return false
    for (const [origin, sessions] of known) if (!hub.isRouted(origin) && sessions.get(session as RouteSession) === true) return true
    return false
  }
  const fetchSessions = createFetchSessions<RouteSession>({ hub, isApp, sessionFor: deps.sessionFor, defaultSession: deps.defaultSession, prepare: async (origin, session) => { await prepare(origin, session, { webrtc: false }) } })
  const relayPages = createRelayConfinement<RouteContents>({ allContents: () => deps.allContents(), onRelay, confinedByRoute: confined, policy: CONFINED })

  /** One change to a session at a time: two callers must not both see it unpointed and both point it. */
  const turns = new Map<RouteSession, Promise<void>>()
  /** Sessions an origin prepared: the shared identity never takes them. */
  const claimed = new WeakSet<RouteSession>()
  const follow = createSystemFollow<RouteSession>({
    config: () => deps.relay?.()?.config() ?? deps.systemConfig?.(),
    composed: () => deps.relay?.()?.config() === undefined ? deps.composedConfig?.() : undefined,
    isBridge: deps.bridge?.is, around: deps.bridge?.around,
    set: async (session, config) => { await within(setProxyOf(session, config, callMs), callMs) },
    kept: (session) => pointedAt.has(session) || temporarySessions.has(session) || deps.ownProxy?.(session) === true,
    inTurn
  })

  async function prepare (origin: string, session: RouteSession, options: PrepareOptions = {}): Promise<void> {
    // A session belongs to one origin's identity: an origin that prepares it takes it from the shared one.
    if (origin !== SHARED_ORIGIN) {
      // What the shared identity set for it (the names the verifier answers for) goes with the claim: the claimant sets its own.
      if (known.get(SHARED_ORIGIN)?.delete(session) === true) bypasses.delete(session)
      claimed.add(session)
    } else if (deps.sharedBypass !== undefined) {
      bypasses.set(session, deps.sharedBypass())
    }
    sessionsOf(origin).set(session, options.webrtc !== false)
    if (options.bypass !== undefined) bypasses.set(session, options.bypass)
    await inTurn(session, async () => { await point(origin, session) })
  }

  /** Runs `work` once the changes already under way to `session` are done, at once when there are none. */
  function inTurn (session: RouteSession, work: () => Promise<void>): Promise<void> {
    const earlier = turns.get(session)
    const turn = earlier === undefined ? work() : earlier.then(work)
    const tracked: Promise<void> = turn.catch(() => {}).finally(() => { if (turns.get(session) === tracked) turns.delete(session) })
    turns.set(session, tracked)
    return turn
  }

  /** What a front is bypassed for: this machine, the root-dot names, and the `extra` host rules of the identity. */
  const routedBypass = (extra?: string): string => [...new Set([ROUTED_BYPASS, deps.rootDotBypass?.(), extra].flatMap((list) => list?.split(';') ?? []).filter((rule) => rule !== ''))].join(';')

  async function pointAt (session: RouteSession, port: number, kind: TunnelKind): Promise<void> {
    if (pointedAt.get(session) === port) {
      // The same front, now leaving by another tunnel: the session is where it was, and only what it is said to be changes.
      pointedVia.set(session, kind)
      return
    }
    await within(setProxyOf(session, { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${String(port)}`, proxyBypassRules: routedBypass(bypasses.get(session)) }, callMs), callMs)
    pointedAt.set(session, port)
    pointedVia.set(session, kind)
  }

  async function point (origin: string, session: RouteSession): Promise<void> {
    const kind = hub.kindOf(origin)
    if (kind !== undefined) {
      await pointAt(session, (await hub.front(origin)).port, kind)
    } else if (pointedAt.has(session)) {
      // Forgotten only once it is done: a session that could not be put back stays marked, so a later pass tries again.
      await follow.put(session)
      unpoint(session)
    }
  }

  /**
   * A rule that reaches nothing, for a session that could not be pointed at the app's front, or must carry nothing until it is: a
   * request there fails, it is never sent direct. The session counts as stopped at once; the rule is set in the session's turn, so
   * a pointing asked for afterwards cannot be overtaken by it.
   */
  async function confine (session: RouteSession): Promise<void> {
    // Recorded, so that switching the route off puts the session back on the system's proxy.
    pointedAt.set(session, CONFINED_FRONT)
    pointedVia.set(session, 'held')
    const stop = async (): Promise<void> => {
      try {
        await within(setProxyOf(session, { mode: 'fixed_servers', proxyRules: unreachable(), proxyBypassRules: CONFINED_BYPASS }, callMs), callMs)
      } catch (error) {
        console.error('[route] could not stop a session that could not be routed:', error)
      }
      // A pointing that ran ahead of this one in the turn recorded its front; the session is on the dead end now.
      pointedAt.set(session, CONFINED_FRONT)
      pointedVia.set(session, 'held')
    }
    await inTurn(session, stop)
  }

  /** Points `session`, once more when putting it back on the system's proxy failed: a session left on a stopped front fails everything. */
  async function pointWithRetry (origin: string, session: RouteSession, webrtc: boolean, routed: boolean): Promise<void> {
    try {
      await prepare(origin, session, { webrtc })
    } catch (error) {
      if (routed) throw error
      console.error('[route] could not put a session back on the system\'s proxy, trying again:', error)
      await prepare(origin, session, { webrtc })
    }
  }

  /** The sessions an identity points at its front, those the identity may not touch (claimed by an origin, or setting a proxy of their own) left out. */
  function sessionsToPoint (origin: string): Array<[RouteSession, boolean]> {
    return [...sessionsOf(origin)].filter(([session]) => origin !== SHARED_ORIGIN || (!claimed.has(session) && deps.ownProxy?.(session) !== true))
  }

  const appRequests = createAppRequests({ setAppProxy: deps.setAppProxy, frontPort: async () => (await hub.front(SHARED_ORIGIN)).port, routedBypass, unreachable, composed: deps.composedConfig, base: deps.startProxy, callMs })

  /**
   * What happens at once, ahead of the queue, when an identity is switched on: every session of it that is not yet pointed at a
   * front is stopped (a rule that reaches nothing), and for the shared identity so are the requests made with no session.
   * Pointing them at the front follows in the queue; until then a request fails and none goes direct.
   */
  function stopFirst (origin: string): void {
    for (const [session] of sessionsToPoint(origin)) if (!pointedAt.has(session)) confine(session).catch(() => {})
    if (origin === SHARED_ORIGIN) appRequests.stop()
  }

  async function apply (origin: string, routed: boolean, cause: RouteChangeCause): Promise<void> {
    // A later change of the same origin is queued behind this one and applies what the setting says now.
    if (hub.isRouted(origin) !== routed) return
    // Asking for a session creates it on disk, so the embed partition is touched only for an app that is routed.
    if (routed && isApp(origin)) sessionsOf(origin).set(deps.sessionFor(deps.embedPartition(origin)), true)
    if (origin === SHARED_ORIGIN) {
      // A session that set its own proxy is not the shared identity's to point or to put back.
      for (const session of [...sessionsOf(origin).keys()]) if (claimed.has(session) || deps.ownProxy?.(session) === true) sessionsOf(origin).delete(session)
    }
    const sessions = [...sessionsOf(origin)]
    const pointed = await Promise.allSettled(sessions.map(async ([session, webrtc]) => { await pointWithRetry(origin, session, webrtc, routed) }))
    for (const [index, outcome] of pointed.entries()) {
      if (outcome.status === 'fulfilled') continue
      console.error('[route] could not point a session of the app at its route:', outcome.reason)
      const failed = sessions[index]?.[0]
      if (routed && failed !== undefined) await confine(failed)
    }
    if (origin === SHARED_ORIGIN) {
      // What the setting says now, not when this change was queued: a flip back on meanwhile must not be undone.
      await appRequests.point(hub.isRouted(SHARED_ORIGIN))
    }
    for (const contents of contentsIn(origin, true)) {
      if (routed) {
        confined.add(contents)
        relayPages.routed(contents)
        contents.setWebRTCIPHandlingPolicy(CONFINED)
      } else if (confined.has(contents)) {
        confined.delete(contents)
        contents.setWebRTCIPHandlingPolicy('default')
      }
    }
    // A session an app's route let go of follows the system again, on the relay's config while it has one.
    relayPages.sync()
    // What was opened before the switch is on the old route (or none), whatever the proxy now says. The sessions are
    // already on the new one, so nothing new opens on the old while the broker's handles are closed.
    await Promise.allSettled(sessions.map(async ([session]) => { await within(session.closeAllConnections(), callMs) }))
    if (isApp(origin)) {
      try {
        await within(Promise.resolve(deps.broker()?.dropOrigin(origin)), callMs)
      } catch (error) {
        console.error('[route] could not close the app\'s open handles:', error)
      }
    }
    // A page that held a peer connection, a worker or an embed from before the switch starts again on the new route. A website's tab moves to the session it now belongs in, which loads it anew.
    if (cause === 'switch' && isApp(origin)) for (const contents of contentsIn(origin, false)) if (contents.getType() !== 'remote') contents.reload()
    // The shared identity's pages are the browser's tabs: they are reloaded so that no peer connection or worker made on the old route survives; the shell's own pages are not.
    if (cause === 'switch' && origin === SHARED_ORIGIN) for (const contents of contentsIn(origin, false)) if (/^https?:/.test(contents.getURL())) contents.reload()
  }

  hub.onChange((origin, routed, cause) => {
    // Synchronously, before anything is queued: the moment an origin is switched on its sessions stop carrying anything direct.
    if (routed && cause === 'switch') stopFirst(origin)
    enqueue(origin, async () => { await apply(origin, routed, cause) })
  })

  deps.onContentsCreated((contents) => {
    if (temporarySessions.has(contents.session)) {
      confined.add(contents)
      contents.setWebRTCIPHandlingPolicy(CONFINED)
    }
    relayPages.created(contents)
    for (const [origin, sessions] of known) {
      if (sessions.get(contents.session as RouteSession) === true && hub.isRouted(origin)) {
        confined.add(contents)
        contents.setWebRTCIPHandlingPolicy(CONFINED)
      }
    }
  })

  const challengeCredentials: RouteController['challengeCredentials'] = (info) => {
    if (!info.isProxy || info.host !== '127.0.0.1') return undefined
    const temporary = temporaryFronts.get(info.port)
    return temporary === undefined ? hub.credentialsForPort(info.port) ?? deps.relay?.()?.credentials(info) ?? deps.nameFront?.(info) ?? deps.bridgeFront?.(info) ?? pinnedCredentials(info) : { username: temporary.username, password: temporary.secret }
  }

  deps.onLogin((event, info, callback) => {
    const credentials = challengeCredentials(info)
    if (credentials === undefined) return
    event.preventDefault()
    callback(credentials.username, credentials.password)
  })

  return {
    challengeCredentials,
    prepare,
    appSessionRegistered: async (origin, session) => {
      try {
        await prepare(origin, session)
        // With the whole browser on, an app set to off keeps its embeds off the shared identity too.
        if (hub.isRouted(origin) || hub.isRouted(SHARED_ORIGIN)) await prepare(origin, deps.sessionFor(deps.embedPartition(origin)))
      } catch (error) {
        // The loader stops the app on this rejection; what the session holds meanwhile reaches nothing.
        if (hub.isRouted(origin)) await confine(session)
        throw error
      }
    },
    prepareSite: async (origin, session, bypass) => { await prepare(origin, session, { bypass }) },
    confineSite: confine,
    // The session that follows the system is stopped for an instant when it is made (before its maker has marked it), but it sends as the system does, so it is never reported as held.
    tunnelOf: (session) => deps.followsSystem?.(session as RouteSession) === true ? undefined : pointedVia.get(session as RouteSession) ?? (deps.ownProxy?.(session as RouteSession) === true ? 'held' : undefined),
    askRouteOf: (session) => askRouteOfSession(session as RouteSession, known, temporarySessions, hub),
    // A routed origin's sessions are on its front, or being stopped and pointed at it.
    resendAppRequests: async () => { await appRequests.resend() },
    systemChanged: async () => (await Promise.all([follow.changed(following()), hub.isRouted(SHARED_ORIGIN) ? undefined : appRequests.point(false)]))[0],
    composedOn: (session) => follow.composedOn(session as RouteSession),
    onBridge: (session) => follow.kindOf(session as RouteSession) === 'bridge',
    sessionKinds: () => countKinds(following().map(follow.kindOf)),
    mirrorSystem: async (session) => {
      await follow.mirror(session)
      // The stop its adoption put it under while the browser was on the tunnel is over: it sets its own proxy.
      unpoint(session)
    },
    startShared: () => {
      if (!hub.isRouted(SHARED_ORIGIN)) return
      stopFirst(SHARED_ORIGIN)
      enqueue(SHARED_ORIGIN, async () => { await apply(SHARED_ORIGIN, true, 'proxy') })
    },
    adopt: (session) => {
      const shared = sessionsOf(SHARED_ORIGIN)
      if (claimed.has(session) || shared.has(session)) return
      shared.set(session, true)
      if (!hub.isRouted(SHARED_ORIGIN)) { follow.adopted(session); return }
      // Stopped before anything can load in it, then pointed once the shared front runs (or claimed away meanwhile).
      confine(session).catch((error: unknown) => { console.error('[route] could not stop a new session:', error) })
      enqueue(SHARED_ORIGIN, async () => {
        if (claimed.has(session) || deps.ownProxy?.(session) === true) { shared.delete(session); return }
        await prepare(SHARED_ORIGIN, session)
      })
    },
    fetchSessionFor: fetchSessions.forOrigin,
    forget: (origin) => {
      enqueue(origin, async () => {
        const sessions = sessionsOf(origin)
        // A session still marked as pointed at a front is put back once more, and let go only when it is.
        for (const session of [...sessions.keys()]) {
          if (pointedAt.has(session)) await prepare(origin, session).catch((error: unknown) => { console.error('[route] a forgotten app\'s session is still on its front:', error) })
          if (!pointedAt.has(session)) { sessions.delete(session); bypasses.delete(session); pointedVia.delete(session) }
        }
        if (sessions.size === 0) known.delete(origin)
        fetchSessions.forget(origin)
      })
    },
    prepareTemporary: async (session, front, kind) => {
      // Registered before the session is pointed, so a web contents made in it meanwhile already has the policy.
      known.get(SHARED_ORIGIN)?.delete(session)
      claimed.add(session)
      temporarySessions.add(session)
      temporaryFronts.set(front.port, front)
      await pointAt(session, front.port, kind)
    },
    releaseTemporary: (session, front) => {
      temporarySessions.delete(session)
      temporaryFronts.delete(front.port)
      unpoint(session)
    },
    relayChanged: relayPages.sync,
    reloadRelayed: () => {
      for (const contents of deps.allContents()) if (!contents.isDestroyed() && onRelay(contents.session) && /^https?:/.test(contents.getURL())) contents.reload()
    },
    sharedSettled: async () => {
      await hub.settled()
      let seen: Promise<void> | undefined
      do {
        seen = queues.get(SHARED_ORIGIN)
        await seen
      } while (queues.get(SHARED_ORIGIN) !== seen)
    },
    settled: async () => {
      await hub.settled()
      let seen: Array<Promise<void>>
      do {
        seen = [...queues.values()]
        await Promise.all(seen)
      } while ([...queues.values()].some((one) => !seen.includes(one)))
    }
  }
}

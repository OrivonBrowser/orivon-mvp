// Wires createBroker (../index.ts) to a real renderer over Electron IPC:
// validates the envelope, derives the origin, rate-limits, times out, and
// routes to the per-capability dispatcher (./dispatch/app.ts, ./dispatch/fs.ts,
// ./dispatch/id.ts, ./dispatch/net.ts -- see ./README.md's Design notes for
// why dispatch lives there and wiring stays here). See ./README.md for the
// two rules every method enforces (origin attribution off the sending
// frame, bytes never over request/response IPC) and ../../contracts/ipc.ts
// for the timeout and no-transferables rules withTimeout() and dispatch()
// below apply.
//
// TESTABLE WITHOUT ELECTRON, the way src/main/registry.ts is:
// `handleControlRequest`, `dispatch` and `registerBrokerIpc` take a
// `Broker` and structurally-typed event/ipcMain/`PortTransport` rather than
// reaching for `electron` themselves -- see README.md's Design notes for
// why. Only `brokerIpcSubsystem`, which nothing in ipc.test.ts calls,
// touches the real `ipcMain`/`MessageChannelMain` value imports below.

import { networkInterfaces } from 'node:os'
import { ipcMain, MessageChannelMain, net } from 'electron'
import type { MessagePortMain, WebContents } from 'electron'
import { CONTROL_CHANNEL, PORT_CHANNEL, SYNC_CONTROL_CHANNEL } from '../../main/channels.js'
import { publishBroker } from '../../main/registry.js'
import type { Subsystem, SubsystemContext } from '../../main/registry.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { dialTcp, listenTcp, nodeFs } from '../adapters/node-adapters.js'
import { listenSecureTcp } from '../adapters/tls-listen-adapter.js'
import { dialTls } from '../adapters/tls-adapter.js'
import { bindUdp } from '../adapters/udp-adapter.js'
import { nodeLedgerStorage } from '../grants/node-ledger-storage.js'
import { cachingProxyProbe } from './proxy-probe.js'
import { systemProxyFor } from '../../main/route/system-proxy.js'
import { dnsResolveOptions } from '../../main/privacy/dns-ask.js'
import { chromiumResolvers } from '../../main/privacy/chromium-resolver.js'
import { heldNodePorts, loopbackPort } from '../../main/verifier/loopback-port.js'
import { ownLoopbackPortCheck } from './own-loopback-ports.js'
import { createWebContextHost } from '../../main/sessions/web-context-host.js'
import { createElectronKeychain } from '../../main/keyring/electron-keychain.js'
import { SESSION_ONLY_STORAGE } from '../../main/keyring/seed-store.js'
import { createPortRegistry } from './relay/port-registry.js'
import { createPendingDials } from './pending-dials.js'
import { admitControlCall, createControlLimiter, runAdmittedCall } from './control-limiter.js'
import { RATE_REFUSAL_MESSAGE } from './token-bucket.js'
import type { ControlLimiter } from './control-limiter.js'
import { additionalProtectedRoots, notifyPickRefused, privateSessionGuard } from './picker-guard-wiring.js'
import { createPickPath } from './picker-dialog.js'
import { createSyncFsPolicy } from './sync-fs-policy.js'
import { handleSyncFsRequest } from './sync-fs.js'
import type { SyncControlEvent, SyncFsPolicy } from './sync-fs.js'
import { callerKeyFromSenderFrame, isAttributedSession } from '../policy/origin.js'
import { fail } from '../errors.js'
import { toFailureResponse } from './response-envelope.js'
import { dispatchApp } from './dispatch/app.js'
import { dispatchFs } from './dispatch/fs.js'
import type { FsTransport } from './dispatch/fs.js'
import { createWatchTransport } from './dispatch/fs-watch.js'
import { dispatchId } from './dispatch/id.js'
import { dispatchNet } from './dispatch/net.js'
import { dispatchWeb } from './dispatch/web.js'
import { dispatchSecrets } from './dispatch/secrets.js'
import { dispatchTrust } from './dispatch/trust.js'
import { envelopeId, isControlMethod, isRequestEnvelope, type ControlCtx } from './ipc-validation.js'
import type { ControlEvent, PortLike, PortPair, PortTransport } from './relay/port-transport.js'
import type { RequestEnvelope, ResponseEnvelope } from '../../contracts/index.js'

export { CONTROL_CHANNEL, PORT_CHANNEL }
export type {
  AppRequestGrantParams, ControlMethod, FsPathWithRecursiveParams, FsReaddirParams, FsReadFileParams, FsRenameParams,
  FsStatParams, FsWriteFileParams, IdPublicKeyParams, IdSignParams,
  NetCancelParams, NetConnectParams, NetCloseParams, NetSetKeepAliveParams, NetSetNoDelayParams, NetUdpBindParams, RequestGrantCtx,
  SecretsDecryptParams, SecretsEncryptParams, TrustCtx, TrustWebsiteScoreParams,
  WebCloseParams, WebEvaluateParams, WebOpenContextParams
} from './ipc-validation.js'
export type {
  ControlEvent, PortDeliveryFrame, PortLike, PortPair, PortTransport, SocketDescriptor, TcpServerDescriptor,
  UdpSocketDescriptor
} from './relay/port-transport.js'
export type { FsControlMethod, FsFileDescriptor, FsHandleDescriptor, FsTransport } from './dispatch/fs.js'
export type { WebControlMethod } from './dispatch/web.js'

/**
 * One request, dispatched to `broker` with the origin THIS FUNCTION derived
 * -- never one from `payload`. Routes by capability prefix to
 * ./dispatch/app.ts, ./dispatch/fs.ts, ./dispatch/id.ts and ./dispatch/net.ts
 * -- each case group below narrows `method` to that module's own slice of
 * `ControlMethod`, so the call is exactly as type-checked as the single
 * switch this replaced.
 */
async function dispatch (
  broker: Broker,
  origin: string,
  method: string,
  payload: unknown,
  event: ControlEvent,
  transport: PortTransport | undefined,
  requestGrantCtx: ControlCtx | undefined,
  fsTransport: FsTransport | undefined,
  abandoned: AbortSignal,
  dialAbandoned: AbortSignal | undefined,
  windowForSender?: (sender: unknown) => unknown
): Promise<unknown> {
  if (!isControlMethod(method)) throw fail('invalid', `unknown control method: ${method}`)

  switch (method) {
    case 'app.manifest':
    case 'app.grants':
    case 'app.requestGrant':
    case 'app.nextOpenUrl':
    case 'app.requestSchemeHandler':
    case 'app.isSchemeHandler':
    case 'app.setProgress': case 'app.setBadge': case 'app.openDevTools':
      // Both closures re-read `event.sender` LIVE, whenever the dialog
      // actually calls them (A153), never a value captured here. `id` is
      // `event.sender` itself: a stable per-tab identity for
      // PendingGrantRequests, distinct from the fresh closures above, which
      // this same tab gets a new pair of on every call.
      return await dispatchApp(broker, origin, method, payload, requestGrantCtx, {
        window: () => windowForSender?.(event.sender),
        stillOn: (checkedOrigin) => !event.sender.isDestroyed() && callerKeyFromSenderFrame(event.sender.mainFrame) === checkedOrigin,
        id: event.sender,
        contents: () => event.sender,
        topFrame: () => event.senderFrame === event.sender.mainFrame
      }, abandoned)
    case 'fs.readFile':
    case 'fs.writeFile':
    case 'fs.mkdir':
    case 'fs.readdir':
    case 'fs.stat':
    case 'fs.rm':
    case 'fs.rename':
    case 'fs.rmdir':
    case 'fs.utimes':
    case 'fs.chmod':
    case 'fs.open':
    case 'fs.read':
    case 'fs.write':
    case 'fs.fstat':
    case 'fs.truncate':
    case 'fs.sync':
    case 'fs.close':
    case 'fs.userSelected':
    case 'fs.dirRmdir':
    case 'fs.dirReaddir':
    case 'fs.dirStat':
    case 'fs.dirMkdir':
    case 'fs.dirRm':
    case 'fs.dirRename':
    case 'fs.dirReadFile':
    case 'fs.dirWriteFile':
    case 'fs.dirOpen':
    case 'fs.dirWatch': case 'fs.watchNext':
      return await dispatchFs(broker, origin, method, payload, fsTransport, abandoned, event)
    case 'id.publicKey':
    case 'id.sign':
      return await dispatchId(broker, origin, method, payload)
    case 'net.connect':
    case 'net.connectSecure':
    case 'net.udpBind':
    case 'net.listen':
    case 'net.listenSecure':
    case 'net.close':
    case 'net.setNoDelay':
    case 'net.setKeepAlive':
    case 'net.lookup': case 'net.resolve':
    case 'net.cancel':
    case 'net.localAddresses':
      return await dispatchNet(broker, origin, method, payload, event, transport, dialAbandoned)
    case 'web.openContext':
    case 'web.evaluate':
    case 'web.close':
    case 'web.awaitClose':
    case 'web.setEmbedScript':
      return await dispatchWeb(broker, origin, method, payload)
    case 'secrets.available':
    case 'secrets.encrypt':
    case 'secrets.decrypt':
      return await dispatchSecrets(broker, origin, method, payload)
    case 'trust.websiteScore':
      return await dispatchTrust(broker, origin, method, payload, requestGrantCtx)
    default: {
      // Exhaustiveness check: if ControlMethod (ipc-validation.ts) ever
      // gains a member no case above names, `method` is not assignable to
      // `never` here and THIS LINE FAILS TO COMPILE -- the guard A185's
      // brief asked for, because nothing else in this switch does (no
      // `assertNever`, no keyed `Record`) and a missed case would otherwise
      // resolve silently to `undefined` instead of a compile error.
      const unrouted: never = method
      throw fail('internal', `unrouted control method: ${unrouted as string}`)
    }
  }
}

/**
 * Races `work` against `timeoutMs`. ../../contracts/ipc.ts's rule 2: this
 * transport fails by SILENCE, and `timeoutMs` is a required field precisely
 * so nothing on this path can forget to bound the wait. The underlying
 * broker call is not cancelled when the timer wins; it is left to settle on
 * its own and its result is discarded. What matters is that the CALLER is
 * never left waiting past its own stated budget. `abandoned` fires when the
 * timer wins, so a call that produces a resource the caller will now never
 * hear about can release it (transport/dispatch/fs.ts's `fs.userSelected`).
 */
async function withTimeout<T> (work: (abandoned: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
  const abandoned = new AbortController()
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      abandoned.abort()
      reject(fail('timeout', `control call exceeded its ${timeoutMs}ms budget`))
    }, timeoutMs)
    timer.unref()
    work(abandoned.signal).then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error: unknown) => { clearTimeout(timer); reject(error) }
    )
  })
}

/**
 * The pure core: one request in, one response out. No Electron, no I/O --
 * everything that touches either is INJECTED (`broker`, `event`,
 * `transport`).
 *
 * Origin derivation happens here and ONLY here (DoD rule 1): `event.
 * senderFrame` is the sole source of the caller's identity. `envelope.
 * payload` is never inspected for anything resembling an origin.
 *
 * `transport` is optional so every call site that never touches net.connect/
 * net.close -- which is most of this file's own test suite -- does not need
 * one; dispatch() throws 'internal' if a call that needs it is ever made
 * without one, which is a wiring bug, not a capability decision.
 *
 * `limiter`, `requestGrantCtx` and `fsTransport` are optional the same way
 * (never throttled; 'internal' from dispatch() if a call needing one of the
 * last two runs without it) -- real wiring always supplies every one of
 * them, see `brokerIpcSubsystem`.
 *
 * `attributed`, when supplied, is `isAttributedSession`'s injected predicate:
 * whether the calling WebContents is attributed to `origin` right now.
 * Attribution is decided once, at the document's own commit
 * (`../../main/sessions/session-attribution.ts`), not re-decided under a
 * live document on every call -- so a document already attributed stays
 * attributed through every call until its next navigation, even if the
 * session its origin belongs in changes meanwhile (a grant never changes
 * it, ADR-0044; a pinned copy going away does). Optional
 * so this file's own test suite, which has nothing to attribute against,
 * keeps exercising everything else unchanged; real wiring always supplies
 * it.
 *
 * `windowForSender`, when supplied, resolves a tab's window for
 * `dispatch()`'s `app.requestGrant` case alone; omitted, that dialog shows
 * unparented, the same optionality `attributed` already has.
 */
export async function handleControlRequest (
  broker: Broker,
  event: ControlEvent,
  envelope: RequestEnvelope<unknown>,
  transport?: PortTransport,
  limiter?: ControlLimiter,
  requestGrantCtx?: ControlCtx,
  fsTransport?: FsTransport,
  attributed?: (sender: unknown, origin: string) => boolean,
  windowForSender?: (sender: unknown) => unknown
): Promise<ResponseEnvelope<unknown>> {
  // The envelope itself is untrusted, not just its payload. Reading
  // `envelope.id` off a null or non-object value throws a TypeError straight
  // out of the ipcMain.handle listener, which reaches the renderer as a
  // rejected invoke() carrying a raw V8 message instead of a ResponseEnvelope
  // -- the one shape every caller on this channel is entitled to. The same
  // defence-in-depth reason as dispatch()'s payload validation: a compromised
  // renderer process reaches this channel directly, without contextBridge.
  if (!isRequestEnvelope(envelope)) {
    return { id: envelopeId(envelope), ok: false, code: 'invalid', message: 'malformed request envelope' }
  }

  const origin = callerKeyFromSenderFrame(event.senderFrame)
  if (origin === null) {
    return { id: envelope.id, ok: false, code: 'denied', message: 'no authenticated origin for this frame' }
  }

  // A document can commit `origin` while its WebContents still sits in the
  // wrong Electron session for it -- see isAttributedSession's own doc
  // (policy/origin.ts) for when and why. Checked right after origin
  // derivation, before the rate limiter spends any of this origin's budget
  // on a call that is refused either way.
  if (attributed !== undefined && !isAttributedSession(event.senderFrame, event.sender, origin, attributed)) {
    return { id: envelope.id, ok: false, code: 'denied', message: 'this document is not in the session its origin belongs to' }
  }

  // A dial is findable by its request id from here on, even while the limiter below holds it, so a cancel sent
  // right behind it always finds it (ADR-0071).
  const dial = (envelope.method === 'net.connect' || envelope.method === 'net.connectSecure' || envelope.method === 'net.resolve') && event.senderFrame !== null
    ? transport?.dials.begin(event.senderFrame, origin, envelope.id)
    : undefined
  try {
    // Checked before dispatch() ever runs, so a throttled call never reaches
    // the broker at all (A38). Which budget a method draws on, and why one of
    // them paces instead of refusing: ./control-limiter.ts.
    if (!(await admitControlCall(limiter, origin, envelope.method, envelope.payload))) {
      return { id: envelope.id, ok: false, code: 'limit', message: RATE_REFUSAL_MESSAGE }
    }
    // The wait can outlast the page, whose files were closed when it went: nothing would close one opened now (./DESIGN.md).
    if (envelope.method === 'fs.open' && callerKeyFromSenderFrame(event.senderFrame) !== origin) return { id: envelope.id, ok: false, code: 'closed', message: 'the page that asked has gone' }

    try {
      const result = await withTimeout(
        async (abandoned) => await runAdmittedCall(limiter, origin, envelope.method, envelope.payload, abandoned,
          async () => await dispatch(broker, origin, envelope.method, envelope.payload, event, transport, requestGrantCtx, fsTransport, abandoned, dial?.signal, windowForSender)),
        envelope.timeoutMs
      )
      return { id: envelope.id, ok: true, result }
    } catch (error) {
      return toFailureResponse(envelope.id, error)
    }
  } finally {
    dial?.end()
  }
}

/** The one method this module needs from `electron`'s real `IpcMain`. Structural, so a test double never needs the real type. */
export interface IpcMainLike {
  handle (
    channel: string,
    listener: (event: ControlEvent, envelope: RequestEnvelope<unknown>) => Promise<ResponseEnvelope<unknown>>
  ): void
}

/** Thin wiring: one `ipcMain.handle` registration over `handleControlRequest`, sharing one `PortTransport`, `FsTransport` and `ControlLimiter` across every call. */
export function registerBrokerIpc (
  ipc: IpcMainLike,
  broker: Broker,
  transport: PortTransport,
  limiter?: ControlLimiter,
  requestGrantCtx?: ControlCtx,
  fsTransport?: FsTransport,
  attributed?: (sender: unknown, origin: string) => boolean,
  windowForSender?: (sender: unknown) => unknown
): void {
  ipc.handle(CONTROL_CHANNEL, async (event, envelope) =>
    await handleControlRequest(broker, event, envelope, transport, limiter, requestGrantCtx, fsTransport, attributed, windowForSender))
}

/**
 * The one method this module needs from `electron`'s real `IpcMain` for the
 * SYNCHRONOUS half, distinct from `IpcMainLike` above: `on`, not `handle`,
 * and the listener sets `event.returnValue` rather than returning a Promise
 * -- `ipcRenderer.sendSync`'s counterpart, never awaited on either side.
 */
export interface IpcMainOnLike {
  on (
    channel: string,
    listener: (event: SyncControlEvent & { returnValue: unknown }, payload: unknown) => void
  ): void
}

/** Thin wiring over `handleSyncFsRequest`, sharing `limiter` with `registerBrokerIpc` so this channel cannot be used to dodge CONTROL_CHANNEL's rate limit. */
export function registerSyncFsIpc (ipc: IpcMainOnLike, policy: SyncFsPolicy, limiter?: ControlLimiter, attributed?: (sender: unknown, origin: string) => boolean): void {
  ipc.on(SYNC_CONTROL_CHANNEL, (event, payload) => {
    event.returnValue = handleSyncFsRequest(policy, event, payload, limiter, attributed)
  })
}

/** A real `PortPair`, backed by an actual `MessageChannelMain`. The one place this module constructs one. */
function realPortPair (): PortPair {
  const { port1, port2 } = new MessageChannelMain()
  const wrapped: PortLike = {
    // `transfer` is `readonly unknown[]` at this structural boundary
    // (./relay/port-transport.ts's own PortPair.port2, `unknown` for the same
    // reason) but is ALWAYS, in production, an array of this module's own
    // freshly-minted MessagePortMain values -- the only thing anything in
    // this file ever puts in one (transport/relay/server.ts's AcceptedMessage.port,
    // the sole BrokerToRendererMessage member that carries a transferable
    // -- contracts/ipc.ts's own header rule 1). Cast at this one real-
    // Electron call site rather than widening MessagePortMain's own
    // `.postMessage` signature.
    // PASSING `undefined` AS THE TRANSFER LIST IS NOT THE SAME AS OMITTING
    // IT. Electron's MessagePortMain binding validates the argument when it
    // is present at all, so `postMessage(message, undefined)` throws
    // "transferables must be an array of MessagePorts" -- and that is every
    // ordinary data message, not just an accept. A plain object PortLike
    // accepts `undefined` happily, so unit tests cannot see this; the real
    // e2e caught it as every socket byte pump failing at once.
    postMessage: (message, transfer) => {
      if (transfer === undefined) port1.postMessage(message)
      else port1.postMessage(message, transfer as MessagePortMain[])
    },
    onMessage: (listener) => { port1.on('message', (event) => { listener(event.data) }) },
    onClose: (listener) => { port1.on('close', listener) },
    close: () => { port1.close() }
  }
  port1.start()
  return { port1: wrapped, port2 }
}

/**
 * Builds the production `Broker` and registers it on `ipcMain`. The one
 * place this module's `electron` value imports are used.
 *
 * `critical: true` (registry.ts's own doc on `Subsystem.critical`): if this
 * fails, no control channel is ever registered and every `orivon.*` call
 * from every app is unroutable for the rest of the run. `main/index.ts`
 * treats a critical failure here as fatal to startup rather than opening a
 * shell window with a dark capability layer (open-questions.md A51).
 */
export const brokerIpcSubsystem: Subsystem = {
  name: 'broker',
  critical: true,
  afterReady: (ctx: SubsystemContext) => {
    const realNow = (): number => Date.now()
    // Thrown rather than skipped: without the route store an app the person routed would go direct.
    const routes = ctx.routes
    if (routes === undefined) throw fail('internal', 'ctx.routes is not published -- the route subsystem is missing or misordered')
    // The names an app dials directly are resolved by Chromium's resolver, the one Secure DNS configures; node-adapters.ts's
    // `resolveHost` and `resolveLookup` use the system's, which never hears of that setting. A routed app resolves nothing
    // here: the name goes to its route.
    const resolvers = chromiumResolvers(async (host) => await net.resolveHost(host))
    const deps: CreateBrokerOptions = {
      dial: dialTcp,
      // `dialTls` -- ADR-0017's real node:tls stack, no override, no new
      // dependency. net.connectSecure now has a control-channel case too
      // (dispatch()'s 'net.connectSecure', via deliverTcpSocket) -- this
      // stays the one place that real dialler is wired in.
      dialSecure: dialTls,
      bind: bindUdp,
      listen: listenTcp,
      listenSecure: listenSecureTcp,
      interfaces: () => networkInterfaces(),
      resolve: resolvers.resolveHost,
      resolveLookup: resolvers.resolveLookup,
      dns: dnsResolveOptions(net),
      // An app the person routed is carried by its route and by nothing else; the others keep the direct path and T20.
      routeFor: routes.hub.routeFor,
      // T20's fail-closed check (security-model.md, docs/open-questions.md
      // A263): does the SYSTEM's proxy apply to this destination? Asked of a
      // session that only ever follows the system (../../main/route/system-proxy.ts),
      // not of the default session: while the whole browser is on the tunnel
      // that one is pointed at the tunnel's front and would always say "a
      // proxy", refusing every app the person left off the tunnel. It is one
      // question for every net capability, not an app-scoped one.
      proxyConfigured: cachingProxyProbe(async (url) => await systemProxyFor(url)),
      // The loopback listeners Orivon runs: an app's loopback grant never reaches them, as no page does (T12).
      ownLoopbackPort: ownLoopbackPortCheck({
        verifier: loopbackPort,
        nodes: heldNodePorts,
        routeFront: (port) => routes.controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port }) !== undefined
      }),
      now: realNow,
      fs: nodeFs(ctx.app.getPath('userData')),
      ledgerStorage: nodeLedgerStorage(ctx.app.getPath('userData')),
      // orivon.fs.userSelected's real OS picker (L5-userselected), worded and
      // parented as `./picker-dialog.ts`'s own doc explains.
      pickPath: createPickPath(),
      // ADR-0033: the identity seed, OS-keyring-backed (Electron
      // `safeStorage`) or, absent a reachable keyring, generated fresh for
      // this process alone -- see ../../main/keyring/seed-store.ts for the
      // full "never falls back to plaintext" reasoning.
      // A private session keeps no identity past its end, so its seed lives in memory only.
      keychain: createElectronKeychain(ctx.app.getPath('userData'), ctx.privateSession ? SESSION_ONLY_STORAGE : undefined),
      // ADR-0019's Electron escape hatch. A LAZY GETTER, not `ctx.broker`
      // itself -- `deps` is built here to CONSTRUCT the broker a few lines
      // below, so `ctx.broker` is not published yet; `web-context-host.ts`'s
      // own header explains why this must stay a thunk, resolved only once
      // `web.openContext` actually runs, well after `publishBroker` below.
      webContextHost: createWebContextHost(() => {
        if (ctx.broker === undefined) throw fail('internal', 'the broker is not published yet')
        return ctx.broker
      }),
      // The picker guard's real inputs -- `./picker-guard-wiring.ts`'s own header.
      additionalProtectedRoots: () => additionalProtectedRoots(ctx.app),
      privateSessionGuard,
      notifyPickRefused: (info) => { notifyPickRefused(info, ctx.showNotice) }
    }
    const transport: PortTransport = { createPortPair: realPortPair, registry: createPortRegistry(), dials: createPendingDials() }
    // fs.open's own per-origin lookup (A184) -- the same generic
    // createPortRegistry `transport.registry` above uses, over
    // FailableFileHandle instead of RegisteredSocket. One instance for the
    // subsystem's whole lifetime, exactly like `transport`. `dirRegistry`
    // (A195) is its DirectoryHandle counterpart, over FailableDirectoryHandle.
    const fsTransport: FsTransport = { registry: createPortRegistry(), dirRegistry: createPortRegistry(), watches: createWatchTransport() }
    const limiter = createControlLimiter(realNow)
    const broker = createBroker(deps)
    // publishBroker (src/main/registry.ts) is the one sanctioned way to set
    // ctx.broker -- it throws instead of silently overwriting if this ever
    // runs twice, so a later subsystem is guaranteed to read this same
    // instance rather than a second, disagreeing one.
    publishBroker(ctx, broker)
    // subsystems.ts lists ../../main/sessions/session-attribution.ts's own
    // subsystem above this one precisely so this is never undefined here --
    // thrown rather than silently skipping the check below, since a broker
    // channel enforcing origin without session would be a capability
    // enforcing less than it claims to (registry.ts's own doc on
    // `Subsystem.critical`, which this subsystem already carries).
    if (ctx.senderAttributed === undefined) throw fail('internal', 'ctx.senderAttributed is not published -- session-attribution subsystem is missing or misordered')
    // `ctx` itself, not a captured `ctx.requestGrant` -- see RequestGrantCtx's own doc (ipc-validation.ts) for why.
    // A lazy read of `ctx.windowForSender`, same reason `webContextHost` above is a thunk:
    // it publishes only once the shell exists, well after this runs.
    registerBrokerIpc(ipcMain, broker, transport, limiter, ctx, fsTransport, ctx.senderAttributed, (sender) => ctx.windowForSender?.(sender as WebContents))

    // ./sync-fs-policy.ts's createSyncFsPolicy calls straight through to
    // broker.fs.confineSync -- ADR-0016's synchronous grant-check/
    // confinement entry point on the SAME broker instance registerBrokerIpc
    // just wired, so a grant issued through any route (the app loader's
    // permission prompt later, src/main/dev-grant.ts's hook today) is live
    // for this channel the instant it lands on that one instance.
    registerSyncFsIpc(ipcMain, createSyncFsPolicy(broker), limiter, ctx.senderAttributed)
  }
}

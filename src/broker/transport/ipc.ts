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
// why. Only `brokerIpcSubsystem` (./ipc-subsystem.ts) touches the real
// `ipcMain`/`MessageChannelMain` value imports.

import { CONTROL_CHANNEL, PORT_CHANNEL, SYNC_CONTROL_CHANNEL, type SyncTurn } from '../../main/channels.js'
import type { Broker } from '../broker-contracts.js'
import type { CallWay } from '../route/provider.js'
import { RATE_REFUSAL_MESSAGE } from './token-bucket.js'
import { admitControlCall, runAdmittedCall } from './control-limiter.js'
import type { ControlLimiter } from './control-limiter.js'
import { handleSyncFsRequest } from './sync-fs.js'
import type { SyncControlEvent, SyncFsPolicy } from './sync-fs.js'
import { createSyncTurns } from './sync-turns.js'
import { callerKeyFromSenderFrame, extensionPrincipalOf, isAttributedSession } from '../policy/origin.js'
import { principalKind } from '../policy/principal.js'
import { fail } from '../errors.js'
import type { PendingDial } from './pending-dials.js'
import { toFailureResponse } from './response-envelope.js'
import { documentOf } from './page-leaving.js'
import { withTimeout } from './with-timeout.js'
import { FILE_CALLS_ALIVE, holdFileCall, notHeld } from './file-calls-held.js'
import { FILE_CALL_METHODS } from '../../shared/file-turns.js'
import { dispatchApp } from './dispatch/app.js'
import { dispatchFetch } from './dispatch/fetch.js'
import { dispatchFs } from './dispatch/fs.js'
import type { FsTransport } from './dispatch/fs.js'
import { dispatchId } from './dispatch/id.js'
import { dispatchNet, isNetControlMethod } from './dispatch/net.js'
import { dispatchPay } from './dispatch/pay.js'
import { dispatchWeb } from './dispatch/web.js'
import { dispatchSecrets } from './dispatch/secrets.js'
import { dispatchTrust } from './dispatch/trust.js'
import { dispatchIntegrations } from './dispatch/integrations.js'
import { dispatchUse } from './dispatch/use.js'
import { reusedIdKind, reusedIdRefusal } from './dispatch/use-stream.js'
import { dispatchDoor } from './dispatch/door.js'
import { senderCaller } from './sender-caller.js'
import { envelopeId, isControlMethod, isRequestEnvelope, type ControlCtx } from './ipc-validation.js'
import type { ControlEvent, PortTransport } from './relay/port-transport.js'
import type { RequestEnvelope, ResponseEnvelope } from '../../contracts/index.js'

export { CONTROL_CHANNEL, PORT_CHANNEL }
export type {
  AppRequestGrantParams, ControlMethod, FsPathWithRecursiveParams, FsReaddirParams, FsReadFileParams, FsRenameParams,
  FetchOpenParams, FsStatParams, FsWriteFileParams, IdPublicKeyParams, IdSignParams,
  NetCancelParams, NetConnectParams, NetCloseParams, NetSetKeepAliveParams, NetSetNoDelayParams, NetUdpBindParams, RequestGrantCtx,
  SecretsDecryptParams, SecretsEncryptParams, TrustCtx, TrustMarkParams, TrustWebsiteScoreParams,
  WebCloseParams, WebEvaluateParams, WebOpenContextParams
} from './ipc-validation.js'
export type {
  ControlEvent, PortDeliveryFrame, PortLike, PortPair, PortTransport, SocketDescriptor, TcpServerDescriptor,
  UdpSocketDescriptor
} from './relay/port-transport.js'
export type { FsControlMethod, FsFileDescriptor, FsHandleDescriptor, FsTransport } from './dispatch/fs.js'
export type { FetchControlMethod, FetchDescriptor } from './dispatch/fetch.js'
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
  requestId: string,
  payload: unknown,
  event: ControlEvent,
  transport: PortTransport | undefined,
  requestGrantCtx: ControlCtx | undefined,
  fsTransport: FsTransport | undefined,
  abandoned: AbortSignal,
  cancelled: AbortSignal | undefined,
  way: CallWay | undefined,
  windowForSender?: (sender: unknown) => unknown
): Promise<unknown> {
  if (!isControlMethod(method)) throw fail('invalid', `unknown control method: ${method}`)

  // Every `net.*` call has one dispatcher, which routes each of its own exhaustively.
  if (isNetControlMethod(method)) return await dispatchNet(broker, origin, method, payload, event, transport, cancelled, way)
  switch (method) {
    case 'app.manifest':
    case 'app.grants':
    case 'app.requestGrant':
    case 'app.nextOpenUrl':
    case 'app.requestSchemeHandler':
    case 'app.isSchemeHandler':
    case 'app.clientId':
    case 'app.setProgress': case 'app.setBadge': case 'app.openDevTools':
      // The caller re-reads `event.sender` live, whenever the dialog calls it (./sender-caller.ts).
      return await dispatchApp(broker, origin, method, payload, requestGrantCtx, senderCaller(event, windowForSender), abandoned)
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
    case 'fetch.open':
      return await dispatchFetch(broker, origin, method, payload, requestGrantCtx, event, transport, abandoned, cancelled)
    case 'web.openContext':
    case 'web.evaluate':
    case 'web.close':
    case 'web.awaitClose':
    case 'web.setEmbedScript':
      return await dispatchWeb(broker, origin, method, payload, event.sender, way)
    case 'secrets.available':
    case 'secrets.encrypt':
    case 'secrets.decrypt':
      return await dispatchSecrets(broker, origin, method, payload)
    case 'trust.websiteScore':
    case 'trust.mark':
      return await dispatchTrust(broker, origin, method, payload, requestGrantCtx, way)
    case 'integrations.installed':
    case 'integrations.install':
      return await dispatchIntegrations(broker, origin, method, payload, requestGrantCtx, event, abandoned, windowForSender)
    case 'use.request':
    case 'use.call':
    case 'use.stream':
    case 'use.next':
    case 'use.cancel':
      return await dispatchUse(broker, origin, method, requestId, payload, requestGrantCtx, event, transport, abandoned, cancelled, windowForSender)
    case 'pay.request':
    case 'pay.status':
      return await dispatchPay(broker, origin, method, payload, requestGrantCtx, event, abandoned, windowForSender)
    case 'door.request':
    case 'door.wait':
      return await dispatchDoor(broker, origin, method, payload, requestGrantCtx, event, abandoned, windowForSender)
    default: {
      // Exhaustiveness check: if ControlMethod (control-methods.ts) ever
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

/** The extension whose own page sent a `use.*` call, as its principal; null for any other method or frame. */
function extensionCaller (event: ControlEvent, method: string, running: ((id: string) => boolean) | undefined): string | null {
  if (running === undefined || !method.startsWith('use.')) return null
  return extensionPrincipalOf(event.senderFrame, event.sender, running)
}

/** The cancel handle of a request a page may withdraw later: a dial or a read whose head is pending (`net.cancel`) or a use call (`use.cancel`). */
function beginPending (transport: PortTransport | undefined, frame: object, origin: string, envelope: RequestEnvelope<unknown>): PendingDial | undefined {
  if (envelope.method === 'net.connect' || envelope.method === 'net.connectSecure' || envelope.method === 'net.resolve' || envelope.method === 'fetch.open') return transport?.dials.begin(frame, origin, envelope.id)
  if (envelope.method === 'use.call' || envelope.method === 'use.stream') return transport?.uses.begin(frame, origin, envelope.id)
  return undefined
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
 *
 * `extensionRunning`, when supplied, is main's answer to whether an extension id is installed and on. With it, a `use.*` call
 * from the top frame of that extension's own page is made as the extension's principal (`extensionPrincipalOf`); every other
 * method, and every frame that is not such a page, is refused as before. Omitted, no extension is ever a caller.
 *
 * `wayOf`, when supplied, names how the calling page leaves (`../route/provider.ts`'s
 * `CallWay`). Asked before anything here waits: the page may be gone by the time the call has its turn.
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
  windowForSender?: (sender: unknown) => unknown,
  extensionRunning?: (id: string) => boolean,
  wayOf?: (sender: unknown, origin: string) => CallWay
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

  const origin = callerKeyFromSenderFrame(event.senderFrame) ?? extensionCaller(event, envelope.method, extensionRunning)
  if (origin === null) {
    return { id: envelope.id, ok: false, code: 'denied', message: 'no authenticated origin for this frame' }
  }

  // A document can commit `origin` while its WebContents still sits in the
  // wrong Electron session for it -- see isAttributedSession's own doc
  // (policy/origin.ts) for when and why. Checked right after origin
  // derivation, before the rate limiter spends any of this origin's budget
  // on a call that is refused either way.
  if (attributed !== undefined && principalKind(origin) !== 'extension' && !isAttributedSession(event.senderFrame, event.sender, origin, attributed)) {
    return { id: envelope.id, ok: false, code: 'denied', message: 'this document is not in the session its origin belongs to' }
  }
  const way = wayOf?.(event.sender, origin)

  // A use call or stream may not take the id of one the frame still has open: the open one keeps its place, and the refusal draws nothing from
  // the origin's budget. Checked in the same turn as the `begin` below, so two requests with one id cannot both pass.
  const reused = event.senderFrame === null ? undefined : reusedIdKind(transport, event.senderFrame, origin, envelope.method, envelope.id)
  if (reused !== undefined) {
    transport?.onReusedId?.(reused)
    return toFailureResponse(envelope.id, reusedIdRefusal())
  }

  // A dial or a use call is findable by its request id from here on, even while the limiter below holds it, so a cancel
  // sent right behind it always finds it (ADR-0071).
  const pending = event.senderFrame === null ? undefined : beginPending(transport, event.senderFrame, origin, envelope)
  // The document that asked ends every call it made that is still open, so the page's own cancel and its leaving withdraw a dial or a use call alike.
  const page = documentOf(event.sender).signal
  const cancelled = pending === undefined ? undefined : AbortSignal.any([pending.signal, page])
  // Held in the turn the request arrives, before anything waits, so that a question sent after it finds it.
  const letGo = event.senderFrame !== null && FILE_CALL_METHODS.has(envelope.method) ? holdFileCall(event.senderFrame, envelope.id) : undefined
  try {
    // Checked before dispatch() ever runs, so a throttled call never reaches
    // the broker at all (A38). Which budget a method draws on, and why one of
    // them paces instead of refusing: ./control-limiter.ts.
    if (!(await admitControlCall(limiter, origin, envelope.method, envelope.payload))) {
      return { id: envelope.id, ok: false, code: 'limit', message: RATE_REFUSAL_MESSAGE }
    }

    if (envelope.method === FILE_CALLS_ALIVE) {
      const gone = event.senderFrame === null ? undefined : notHeld(event.senderFrame, envelope.payload)
      return gone === undefined ? { id: envelope.id, ok: false, code: 'invalid', message: 'fs.alive requires { requestIds: string[] }' } : { id: envelope.id, ok: true, result: gone }
    }

    try {
      const result = await withTimeout(
        async (abandoned) => await runAdmittedCall(limiter, origin, envelope.method, envelope.payload, abandoned,
          async () => {
            // The wait in line can outlast the page, whose files were closed when it went: nothing would close one opened now (./DESIGN.md).
            if (envelope.method === 'fs.open' && callerKeyFromSenderFrame(event.senderFrame) !== origin) throw fail('closed', 'the page that asked has gone')
            return await dispatch(broker, origin, envelope.method, envelope.id, envelope.payload, event, transport, requestGrantCtx, fsTransport, abandoned, cancelled, way, windowForSender)
          }),
        envelope.timeoutMs,
        page
      )
      return { id: envelope.id, ok: true, result }
    } catch (error) {
      return toFailureResponse(envelope.id, error)
    }
  } finally {
    letGo?.()
    pending?.end()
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
  windowForSender?: (sender: unknown) => unknown,
  extensionRunning?: (id: string) => boolean,
  wayOf?: (sender: unknown, origin: string) => CallWay
): void {
  ipc.handle(CONTROL_CHANNEL, async (event, envelope) =>
    await handleControlRequest(broker, event, envelope, transport, limiter, requestGrantCtx, fsTransport, attributed, windowForSender, extensionRunning, wayOf))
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
    listener: (event: SyncControlEvent & { returnValue: unknown }, payload: unknown, ticket?: unknown) => void
  ): void
}

/** Wiring over `handleSyncFsRequest`, for the one call of a page that holds the ticket (./sync-turns.ts). */
export function registerSyncFsIpc (ipc: IpcMainOnLike, policy: SyncFsPolicy, attributed?: (sender: unknown, origin: string) => boolean): void {
  const turns = createSyncTurns()
  ipc.on(SYNC_CONTROL_CHANNEL, (event, payload, ticket) => {
    const { granted, next } = turns.take(event.sender, ticket)
    const turn: SyncTurn = granted ? { ticket: next, answer: handleSyncFsRequest(policy, event, payload, attributed) } : { ticket: next }
    event.returnValue = turn
  })
}

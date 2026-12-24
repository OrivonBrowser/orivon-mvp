// Type-only shapes for ./main-world-socket.ts's `installOrivon` bridge
// argument (MainWorldBridge, below) and its own members' return values (the
// rest of this file). Split out under code-guidelines.md Rule 2 -- by
// concern (this is "what crosses the bridge", separate from "how a real
// WHATWG stream is built over it", which that file still owns), not by line
// count. MainWorldBridge itself moved out of installOrivon's own signature
// for the identical reason (A178's precedent: continue an existing split
// seam rather than cut a file arbitrarily) -- installOrivon's parameter list
// carried this whole shape inline, which is most of what pushed that file to
// Rule 2's 500-line ceiling.
//
// SAFE DESPITE THE INSTALLERS' SERIALISED-FUNCTION CONSTRAINT (every helper
// an installer needs is declared inside its body or taken from the slot, because `Function.prototype.toString()` only captures its
// compiled JS, not anything it imports). None of that applies here:
// TypeScript erases every interface below entirely before compilation --
// there is no JS output for an `interface` at all -- so nothing in this file
// ever reaches the main world; only the installers' own compiled bodies do.

import type { DnsRecord, DnsRecordType } from '../../contracts/index.js'
import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { MakeCodeStream, StreamSource } from './main-world-code-stream.js'
import type { DirectoryEntry, FileStat, FolderChange, LookupAddress, SecureHandshake, SendRefusal, UdpSocket } from '../../contracts/handles.js'
import type { BareWorkerBridge } from '../ports/bare-worker.js'
import type { AcceptedHandshake, BarePaths, BindScope, CapabilityRequest, GroupOptions, InstallOutcome, InstallRequest, InstalledPackage, SecureConnectOptions, SecureListenOptions } from '../../contracts/index.js'
import type { ResponseEnvelope } from '../../contracts/ipc.js'
import type { MarkResult } from '../../contracts/mark.js'
import type { WebsiteScore } from '../../contracts/trust.js'
import type { PaymentReceipt, PaymentRequest, PaymentStatus } from '../../contracts/pay.js'

/**
 * What surface/orivon.ts's fsOpen bridge closure resolves to -- narrower
 * than `FileHandle` (contracts/handles.ts): no `readable`/`writable`, which
 * the main world builds from `read`/`write` (`MainWorldFile`), and no
 * live-pushed `closed`. Every method here is a plain request/reply
 * CONTROL_CHANNEL round trip -- unlike net.connect, fs.open needs no
 * per-socket port or byte pump.
 */
export interface MainWorldFileBridge {
  readonly id: string
  /** The file's basename (`FileHandle.name`). */
  readonly name: string
  read: (opts: { position: number, length: number }) => Promise<Uint8Array>
  write: (opts: { position: number, data: Uint8Array }) => Promise<number>
  stat: () => Promise<FileStat>
  truncate: (length: number) => Promise<void>
  sync: () => Promise<void>
  close: () => Promise<void>
}

/** The file handle a page holds: the bridge's calls, and `FileHandle`'s stream factories, made in the main world from `read` and `write`. */
export interface MainWorldFile extends MainWorldFileBridge {
  readable: (opts?: { start?: number, end?: number }) => ReadableStream<Uint8Array>
  writable: (opts?: { start?: number }) => WritableStream<Uint8Array>
}

/**
 * What ./web.ts's webOpenContext bridge closure resolves to
 * (ADR-0019) -- `MainWorldFileBridge`'s own sibling: no `readable`/
 * `writable`, no native stream machinery, because every member here is a
 * plain request/reply CONTROL_CHANNEL round trip, `web.evaluate`/`web.close`
 * included. `closed` is a REAL, live-settling promise despite that -- see
 * ./web.ts's own header for the `web.awaitClose` long-poll it is
 * built from.
 */
export interface MainWorldWebContextBridge {
  readonly id: string
  readonly origin: string
  readonly closed: Promise<void>
  evaluate: (script: string, options?: { readonly timeoutMs?: number }) => Promise<unknown>
  close: () => Promise<void>
}

/**
 * What surface/orivon.ts's fsUserSelectedDirectory bridge closure resolves
 * to (A195) -- `MainWorldFileBridge`'s own counterpart for `DirectoryHandle`
 * (contracts/handles.ts), same reasoning: every member is a plain
 * request/reply round trip, so this needs no main-world stream machinery
 * either. `open` resolves the SAME raw shape `MainWorldFileBridge` is --
 * `DirectoryHandle.open()` returns a real `FileHandle`, routed through
 * fs.open's existing wire methods (transport/dispatch/fs.ts's own `fs.dirOpen` case),
 * not a second file-handle mechanism.
 */
export interface MainWorldDirectoryBridge {
  readonly id: string
  readdir: (path?: string, kinds?: boolean) => Promise<readonly string[] | readonly DirectoryEntry[]>
  rmdir: (path: string) => Promise<void>
  stat: (path?: string) => Promise<FileStat>
  mkdir: (path: string, opts?: { recursive?: boolean }) => Promise<void>
  rm: (path: string, opts?: { recursive?: boolean }) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  readFile: (path: string) => Promise<Uint8Array>
  writeFile: (path: string, data: Uint8Array) => Promise<void>
  open: (path: string, flags: string) => Promise<MainWorldFileBridge>
  watch: (opts?: { path?: string, recursive?: boolean }) => Promise<MainWorldWatchBridge>
  close: () => Promise<void>
}

/** One hand-over of a watch's changes; `done` ends it, `code` saying why when it did not end cleanly. */
export interface WatchBatch {
  readonly changes: readonly FolderChange[]
  readonly done: boolean
  readonly code?: OrivonErrorCode
}

/** A `FolderWatch` before the main world builds its `changes` stream over `next`. */
export interface MainWorldWatchBridge {
  readonly id: string
  readonly closed: Promise<void>
  next: () => Promise<WatchBatch>
  close: () => Promise<void>
}

/** What `use.request` answers for one granted code: its name and the functions of the groups the person granted. Plain data from the main process, checked again by `installOrivon` before it builds a handle from it. */
export interface MainWorldCodeSpec {
  readonly code: string
  readonly functions: readonly string[]
  /** The functions among `functions` that stream their result, which the handle gives as a `CodeStream`. Absent when none does. */
  readonly streams?: readonly string[]
}

/**
 * What ./pay.ts's payRequestBridge resolves to: a payment the browser accepted for asking. `done` and `closed` are live promises built
 * from `pay.status` long polls in the isolated world, so a page that reads neither still sees them settle in the browser's own time;
 * `done` rejects `denied` or `unreachable` with one message each and no other field.
 */
export interface MainWorldPayBridge {
  readonly id: string
  status: () => Promise<PaymentStatus>
  readonly done: Promise<PaymentReceipt>
  readonly closed: Promise<void>
  close: () => Promise<void>
}

/**
 * What `fetch.open` answers for a read, less the handle id, which stays in the isolated world with the body's port: the page's
 * `Response` is built from these fields alone. Plain data from the main process, checked again by `main-world-fetch.ts`.
 */
export interface MainWorldFetchHead {
  readonly status: number
  readonly statusText: string
  readonly headers: ReadonlyArray<readonly [string, string]>
  readonly url: string
  readonly redirected: boolean
  readonly checked: boolean
  readonly hasBody: boolean
}

/** What a page's call may say to `fetch.open`: the address, and the two options it may choose. Built in the main world from copied fields. */
export interface MainWorldFetchPayload {
  readonly input: string
  readonly method?: 'GET' | 'HEAD'
  readonly range?: string
}

/**
 * What ./fetch.ts's `fetchOpen` resolves to: the head and, when the read has a body, the closures of its read half. The port itself
 * stays in the isolated world. Without a body `onData`, `onReadEnd`, `reportConsumed` and `cancel` do nothing.
 */
export interface MainWorldFetchBridge {
  readonly head: MainWorldFetchHead
  readonly onData: (cb: (chunk: Uint8Array) => void) => void
  readonly onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  readonly reportConsumed: (bytesConsumed: number) => void
  /** Gives the body up: closes its port, which stops the browser's pump and ends the read. Never throws. */
  readonly cancel: () => void
}

/** The folder handle a page holds: the bridge's calls, with `readdir` taking `DirectoryHandle`'s own options. */
export interface MainWorldDirectory extends Omit<MainWorldDirectoryBridge, 'readdir' | 'watch'> {
  watch: (opts?: { path?: string, recursive?: boolean }) => Promise<unknown>
  readdir: (path?: string, opts?: { kinds?: boolean }) => Promise<readonly string[] | readonly DirectoryEntry[]>
}

export interface OrivonLimits {
  readonly readWindowBytes: number
  readonly writeWindowBytes: number
  readonly inboundDatagramWindow: number
  readonly outboundDatagramWindow: number
}

/** One UDP packet, as the page sees it. Mirrors contracts/handles.ts's Datagram. */
export interface MainWorldDatagram {
  readonly data: Uint8Array
  readonly address: string
  readonly port: number
  readonly family: 'IPv4' | 'IPv6'
  readonly ttl?: number
}

/**
 * What surface/orivon.ts's netUdpBind closure resolves to -- ../ports/datagram.ts's
 * DatagramPort plus the bind descriptor and the one control-channel operation
 * a UDP socket has (close).
 *
 * `onDropped` is PUSH-BASED rather than a pair of getters, and that is not a
 * style choice: a value returned synchronously across contextBridge's proxy is
 * unproven on this path, while sync-void calls with callbacks are exactly what
 * the rest of this bridge already does and what the 2026-09-05 probe confirmed.
 */
export interface MainWorldUdpBridge {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
  readonly onDatagram: (cb: (datagram: MainWorldDatagram) => void) => void
  /** Several inbound datagrams in one buffer (../../shared/datagram-batch.ts). */
  readonly onDatagrams: (cb: (data: Uint8Array, peers: readonly string[]) => void) => void
  readonly onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  readonly onDropped: (cb: (inbound: number, outbound: number) => void) => void
  /** Fires once per refused outbound datagram (A87), feeding buildUdpSocket's `refusals` stream. */
  readonly onRefusal: (cb: (refusal: SendRefusal) => void) => void
  readonly onFatal: (cb: (code: OrivonErrorCode) => void) => void
  readonly reportConsumed: (datagrams: number, bytes: number) => void
  readonly send: (datagram: MainWorldDatagram) => Promise<void>
  /** `count` outbound datagrams in one buffer, within the window `onSettled` gives back. */
  readonly sendMany: (data: Uint8Array, peers: readonly string[], count: number) => void
  readonly onSettled: (cb: (count: number) => void) => void
  /** `UdpMulticast` (contracts/datagram.ts), one control-channel call each. */
  readonly joinGroup: (group: string, options?: GroupOptions) => Promise<void>
  readonly leaveGroup: (group: string, options?: GroupOptions) => Promise<void>
  readonly setMulticastInterface: (address: string) => Promise<void>
  readonly setMulticastLoopback: (on: boolean) => Promise<void>
  readonly closed: Promise<void>
  readonly close: () => Promise<void>
}

/**
 * What surface/orivon.ts's netListen closure resolves to -- ../ports/server.ts's
 * ServerPort plus the listen descriptor and the one control-channel operation
 * a TcpServer has (close).
 *
 * `onConnection` is PUSH-BASED, matching `MainWorldUdpBridge.onDatagram`'s own
 * reasoning above: a value returned synchronously across contextBridge's
 * proxy is unproven on this path, while a callback registered once and
 * invoked repeatedly is exactly what the 2026-09-05 probe confirmed and what
 * the rest of this bridge already does.
 */
export interface MainWorldServerBridge {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
  readonly onConnection: (cb: (socket: MainWorldSocketBridge) => void) => void
  readonly onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  /** One unit of accept demand -- called ONLY from ./main-world-sockets.ts's buildServer `pull()`; see that file's header and open-questions.md A185. */
  readonly reportAccepted: () => void
  readonly closed: Promise<void>
  readonly close: () => Promise<void>
}

/** The shape ../ports/socket.ts's SocketPort plus a connection descriptor and the three control-channel operations net.connect doesn't otherwise expose -- what surface/orivon.ts's netConnect bridge closure resolves to. Also what one accepted connection's own bridge is shaped as (surface/orivon.ts's buildAcceptedBridge) -- an accepted socket and a dialled one are the same thing once accepted. */
export interface MainWorldSocketBridge {
  readonly id: string
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  readonly onData: (cb: (chunk: Uint8Array) => void) => void
  readonly onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  readonly reportConsumed: (bytesConsumed: number) => void
  readonly write: (chunk: Uint8Array) => Promise<void>
  readonly endWrite: () => Promise<void>
  readonly abortWrite: () => void
  /** Fires once if the write direction fails outright, or the port goes silent past the timeout -- see ../ports/socket.ts's own SocketPort.onFatal. */
  readonly onFatal: (cb: (code: OrivonErrorCode) => void) => void
  readonly closed: Promise<void>
  readonly close: () => Promise<void>
  readonly setNoDelay: (on: boolean) => Promise<void>
  readonly setKeepAlive: (on: boolean, initialDelayMs?: number) => Promise<void>
  /** A `net.connectSecure` socket's handshake facts, or a `net.listenSecure` connection's (which also carry `servername`): plain data from the broker, absent on every other socket. */
  readonly tls?: SecureHandshake | AcceptedHandshake
}

/** What `orivon.bare.run` hands the main world (provisional): declared in `../ports/bare-worker.ts`, which makes it. */
export type MainWorldBareWorkerBridge = BareWorkerBridge

/**
 * The full shape `surface/orivon.ts` passes as installOrivon's `bridge`
 * argument -- one plain proxied closure per orivon.* method that needs a
 * main-world build step, each wrapped exactly once (`./main-world-socket.ts`'s
 * own `buildSocket`/`buildFile`/`buildWebContext`/`buildUdpSocket`/
 * `buildServer`/`buildDirectory`, or called directly for the methods that
 * need no such wrapping). Moved here from installOrivon's own signature --
 * see this file's own header.
 */
export interface MainWorldBridge {
  appManifest: () => Promise<unknown>
  appGrants: () => Promise<unknown>
  /** `LIMITS.undeclaredResources`: a value, since the page world imports nothing. */
  undeclaredResources?: Readonly<Record<string, number>>
  appRequestGrant: (request: CapabilityRequest) => Promise<boolean>
  /** Registers a page's listener in the isolated world, which runs the poll for links (./open-url.ts); returns the removal. */
  appOnOpenUrl: (listener: (url: string) => void) => () => void
  appRequestSchemeHandler: (scheme: string) => Promise<boolean>
  appIsSchemeHandler: (scheme: string) => Promise<boolean>
  /** `orivon.app.clientId`: this computer's id for the page's site, a plain string. */
  appClientId: () => Promise<string>
  /** `orivon.integrations.installed`: plain data, one entry for each installed package. */
  integrationsInstalled: () => Promise<readonly InstalledPackage[]>
  /** `orivon.integrations.install`: how the sheet the browser drew ended, as one of four words. */
  integrationsInstall: (request: InstallRequest) => Promise<InstallOutcome>
  appSetProgress: (value: number | 'busy' | null) => Promise<void>
  appOpenDevTools: () => Promise<boolean>
  fsReadFile: (path: string) => Promise<Uint8Array>
  fsWriteFile: (path: string, data: Uint8Array) => Promise<void>
  /**
   * ADR-0016's synchronous calls: readFileSync, and the path-based twin the
   * page's shim reaches under `Symbol.for('orivon.synchronous')`. `op` is one
   * of `../../broker/transport/sync-fs.ts`'s `SyncFsOp`. Returns the raw
   * envelope, NEVER throws -- a value THROWN by this closure would cross the
   * contextBridge proxy boundary back into this main-world code stripped
   * of everything but `.message` (found live; see surface/orivon.ts's own
   * `fsSyncEnvelope` for the full argument), so the failure shape
   * is built and thrown by `./main-world-socket.ts`'s own `installOrivon`,
   * entirely inside that already-main-world function, from data that
   * crossed intact instead.
   */
  fsSync: (op: string, args: unknown[]) => ResponseEnvelope<unknown>
  // The extended fs surface -- no main-world stream
  // wrapping needed, exactly like fsReadFile/fsWriteFile above, so these
  // four are plain proxied closures too.
  fsMkdir: (path: string, opts?: { recursive?: boolean }) => Promise<void>
  fsReaddir: (path: string, kinds?: boolean) => Promise<readonly string[] | readonly DirectoryEntry[]>
  fsRmdir: (path: string) => Promise<void>
  fsUtimes: (path: string, atimeMs?: number, mtimeMs?: number) => Promise<void>
  fsChmod: (path: string, mode: number) => Promise<void>
  fsStat: (path: string) => Promise<FileStat>
  fsRm: (path: string, opts?: { recursive?: boolean }) => Promise<void>
  fsRename: (from: string, to: string) => Promise<void>
  /**
   * Resolves to a `MainWorldFileBridge` -- itself a plain object of MORE
   * proxied closures (read/write/stat/truncate/sync/close), each its own
   * round trip. Needs no main-world stream wrapping, same reasoning as
   * fsMkdir/fsReaddir/etc. above; `./main-world-files.ts`'s `buildFile`
   * still wraps each nested closure in `callRevived`, because EVERY one of
   * them crosses back into the isolated world independently and could reject.
   */
  fsOpen: (path: string, flags: string) => Promise<MainWorldFileBridge>
  /** `orivon.fs.userSelected`'s FILE shape (A194, d-0032). `installOrivon`'s own `api.fs.userSelected` routes here for every call except `{ directory: true }`. Resolves the same raw `MainWorldFileBridge` shape `fsOpen` does; `buildFile` wraps each entry. */
  fsUserSelected: (opts?: { multiple?: boolean }) => Promise<readonly MainWorldFileBridge[]>
  /** `orivon.fs.userSelected`'s FOLDER shape (A195) -- a separate closure, not a widened `fsUserSelected`, since the two resolve genuinely different shapes (capability-api.ts's own overload split). `buildDirectory` is this one's `buildFile`. */
  fsUserSelectedDirectory: () => Promise<MainWorldDirectoryBridge | null>
  idPublicKey: (curve: string) => Promise<Uint8Array>
  idSign: (curve: string, payload: Uint8Array) => Promise<Uint8Array>
  /** ADR-0033: plain request/reply, exactly `idPublicKey`/`idSign`'s own shape -- no main-world stream wrapping needed. */
  secretsAvailable: () => Promise<boolean>
  secretsEncrypt: (plaintext: Uint8Array) => Promise<Uint8Array>
  secretsDecrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>
  /** ADR-0058: plain request/reply carrying a string in and two plain fields out. */
  trustWebsiteScore: (address: string) => Promise<WebsiteScore>
  /** `orivon.trust.mark`: what an `<orivon-mark of>` draws for `of`, as plain data. */
  trustMark: (of: string) => Promise<MarkResult>
  /** ADR-0019 -- resolves a `MainWorldWebContextBridge`, `fsOpen`'s own shape of counterpart (a plain object of MORE proxied closures, no native stream). `./main-world-socket.ts`'s own `buildWebContext` wraps it the same way `buildFile` wraps `fsOpen`'s. Takes `origin` folded into `opts`, unlike the public `openContext(origin, options?)` two-argument shape `installOrivon` builds, which merges them back in before calling this. */
  /** ADR-0019 -- resolves a `MainWorldWebContextBridge`, `fsOpen`'s own shape of counterpart (a plain object of MORE proxied closures, no native stream). `./main-world-files.ts`'s `buildWebContext` wraps it the same way `buildFile` wraps `fsOpen`'s. Takes `origin` folded into `opts`, unlike the public `openContext(origin, options?)` two-argument shape `installOrivon` builds, which merges them back in before calling this. */
  webOpenContext: (opts: { origin: string, width?: number, height?: number }) => Promise<MainWorldWebContextBridge>
  /** ADR-0039 -- plain request/reply, `idPublicKey`'s own shape: no main-world wrapping needed. */
  webSetEmbedScript: (source: string) => Promise<void>
  /** `onAbandon` registers the page's cancel for the pending call (ADR-0071): the page's `AbortSignal` itself cannot cross this bridge. */
  netConnect: (opts: { host: string, port: number }, onAbandon?: (listener: () => void) => void) => Promise<MainWorldSocketBridge>
  /** net.connectSecure's own closure -- resolves to netConnect's bridge shape plus `tls`; `./main-world-sockets.ts`'s `buildSocket` is shared by both (Rule 3). The options pass through untouched: the broker validates them. */
  netConnectSecure: (opts: Omit<SecureConnectOptions, 'signal'>, onAbandon?: (listener: () => void) => void) => Promise<MainWorldSocketBridge>
  netUdpBind: (opts: { port: number, scope?: BindScope, reuseAddress?: true }) => Promise<MainWorldUdpBridge>
  netListen: (opts: { port: number, scope?: BindScope }) => Promise<MainWorldServerBridge>
  /** `orivon.use`: the answer of `use.request`, one entry per code asked. `installOrivon` builds the handles; nothing in the answer is trusted until it has checked the names. */
  useRequest: (codes: readonly string[], groups?: readonly string[]) => Promise<ReadonlyArray<MainWorldCodeSpec | null>>
  /** One function of one granted code (`use.call`); `onAbandon` registers the page's withdrawal, which sends `use.cancel`. */
  useCall: (code: string, fn: string, args: readonly unknown[], onAbandon?: (listener: () => void) => void) => Promise<unknown>
  /** One function of one granted code that streams its result (`use.stream`): the closures `./main-world-code-stream.ts` builds the page's `CodeStream` from, handed over at once. */
  useStream: (code: string, fn: string, args: readonly unknown[]) => StreamSource
  /** `orivon.pay`: asks for a payment and follows it. `PaymentRequest` is copied field by field in the main world before it crosses. */
  payRequest: (request: PaymentRequest) => Promise<MainWorldPayBridge>
  /** `orivon.fetch`: opens a read. `onAbandon` registers the page's withdrawal (its `AbortSignal` cannot cross), which sends `net.cancel` for the pending open. */
  fetchOpen: (payload: MainWorldFetchPayload, onAbandon?: (listener: () => void) => void) => Promise<MainWorldFetchBridge>
  /** net.listenSecure's own closure -- resolves to netListen's bridge shape, each connection's bridge carrying its `tls`. The options, key material included, cross once, here, and the broker validates them. */
  netListenSecure: (opts: SecureListenOptions) => Promise<MainWorldServerBridge>
  /** `net.lookup` (d-0030) -- plain data, not a bridge: no per-socket state to wrap, unlike every other `net*` entry above. */
  netLookup: (opts: { hostname: string }) => Promise<readonly LookupAddress[]>
  /** `orivon.bare.versions` (provisional): a plain value read once when the page loads, null where no runtime is pinned. */
  bareVersions: { readonly bare: string } | null
  bareRun: (entry: string, args?: readonly string[]) => Promise<MainWorldBareWorkerBridge>
  barePaths: () => Promise<BarePaths>
  /** `net.resolve`, plain data too; `onAbandon` as `netConnect`'s. */
  netResolve: (opts: { hostname: string, type: DnsRecordType }, onAbandon?: (listener: () => void) => void) => Promise<readonly DnsRecord[]>
  /** `net.localAddresses`, plain data as `netLookup`. */
  netLocalAddresses: () => Promise<readonly LookupAddress[]>
}

/** The four `CallSite.prototype` methods `./main-world-attribution.ts`'s `mapFrames` needs, saved once at install rather than read live (that file's README.md Design notes) -- moved here for the same Rule 2 reason as everything else in this file: an `interface` produces no JS. */
export interface CallSiteMethods {
  getFileName?: NodeJS.CallSite['getFileName'] | undefined
  getScriptNameOrSourceURL?: NodeJS.CallSite['getScriptNameOrSourceURL'] | undefined
  isEval?: NodeJS.CallSite['isEval'] | undefined
  getEvalOrigin?: NodeJS.CallSite['getEvalOrigin'] | undefined
}

/** A stack frame as the attribution reads it. */
export interface SurfaceFrame { fileName?: string, scriptNameOrSourceURL?: string, evalOrigin?: string }

/** The read half of a port `creditedReadable` turns into a stream: a socket's, or the body of an `orivon.fetch` read. */
export interface CreditedReadPort {
  readonly onData: (cb: (chunk: Uint8Array) => void) => void
  readonly onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  /** Bytes the stream's consumer has taken, so the sender may send that many more. */
  readonly reportConsumed: (bytesConsumed: number) => void
}

export interface CreditedReadHooks {
  /** Runs after the stream is errored by an abrupt end of the read, with the error it was errored with. */
  readonly onError?: (error: Error) => void
  /** Runs when the stream's consumer cancels it. */
  readonly onCancel?: () => void
  /** Runs once, when the stream reaches its end however it got there: the read ended, the consumer cancelled, or `close` or `fail` was called. */
  readonly onSettled?: () => void
}

export interface CreditedRead {
  readonly readable: ReadableStream<Uint8Array>
  /** Closes the stream for a close the page asked for; a stream already over stays as it is. */
  readonly close: () => void
  /** Errors the stream with `error`; a stream already over stays as it is. */
  readonly fail: (error: Error) => void
}

export type CreditedReadable = (port: CreditedReadPort, limits: Pick<OrivonLimits, 'readWindowBytes'>, hooks?: CreditedReadHooks) => CreditedRead

/** Where a fetch body's chunks, its end and a failure are delivered. Once the read's window is full the page's stream is its only strong holder. */
export interface FetchSink { data?: (chunk: Uint8Array) => void, end?: (code: OrivonErrorCode | undefined, platformCode?: string) => void, fail?: (error: Error) => void }
/** How the isolated world's callbacks reach a `FetchSink`: strongly while the read wants more bytes, through a `WeakRef` alone once its window is full. */
export interface FetchCell { ref: WeakRef<FetchSink> | undefined, strong: FetchSink | undefined }
export interface FetchLink { port: CreditedReadPort, sink: FetchSink, cell: FetchCell, release: () => void }

/** Reads and writes of plain data that run no getter, setter or prototype of the page's (./main-world-values.ts). */
export interface SurfaceValues {
  readonly ownProperty: (value: object, key: PropertyKey) => PropertyDescriptor | undefined
  readonly field: (value: unknown, key: PropertyKey) => unknown
  readonly setItem: (list: unknown[], index: number, value: unknown) => void
  readonly setField: (to: object, key: string, value: unknown) => void
  readonly listed: (names: unknown, name: string) => boolean
  readonly isArray: (value: unknown) => value is unknown[]
  readonly freeze: <T>(value: T) => Readonly<T>
  readonly charCodeAt: (text: string, index: number) => number
  readonly ownKeys: (value: object) => Array<string | symbol>
}

/** What the installers hand each other in the main world, in the slot ./main-world-errors.ts makes and installOrivon removes. */
export interface SurfaceBuilders {
  toOrivonError: (code: OrivonErrorCode, options?: { message?: string, platformCode?: string }) => Error & { code: OrivonErrorCode, platformCode?: string }
  /** The real `Error` a bridge rejection stands for, or what was thrown when it is not one of ours. */
  revived: (error: unknown) => unknown
  callRevived: <T>(promise: Promise<T>) => Promise<T>
  pageClosed: (closed: Promise<void>) => Promise<void>
  /** A `ReadableStream` over `port`'s read half with the window `limits.readWindowBytes`, the one both a socket and an `orivon.fetch` body are built from. */
  creditedReadable: CreditedReadable
  buildSocket: (s: MainWorldSocketBridge) => unknown
  buildServer: (s: MainWorldServerBridge) => unknown
  buildUdpSocket: (u: MainWorldUdpBridge) => UdpSocket
  buildFile: (f: MainWorldFileBridge) => MainWorldFile
  buildDirectory: (d: MainWorldDirectoryBridge) => MainWorldDirectory
  buildWebContext: (w: MainWorldWebContextBridge) => MainWorldWebContextBridge
  captureCaller: (exclude: (...args: never[]) => unknown) => { tampered: boolean, frames: SurfaceFrame[] }
  callerIsRefused: (frames: readonly SurfaceFrame[]) => boolean
  guarded: <F extends (...args: never[]) => unknown>(fn: F, sync?: boolean) => F
  values: SurfaceValues
  makeCodeStream: MakeCodeStream
  makeUse: (bridge: Pick<MainWorldBridge, 'useRequest' | 'useCall' | 'useStream'>) => (codes: unknown, options: unknown) => Promise<unknown>
  makeRequestIdentity: (bridge: Pick<MainWorldBridge, 'useRequest' | 'useCall'>) => (opts: unknown) => Promise<object | null>
  payRequestCopy: (request: unknown) => PaymentRequest
  buildPayment: (p: MainWorldPayBridge) => object
  buildBareWorker: (w: MainWorldBareWorkerBridge) => unknown
  linkBody: (opened: MainWorldFetchBridge, windowBytes: number, giveUp: () => void) => FetchLink
  abortOf: (cell: FetchCell, cancel: () => void, closed: () => Error) => () => void
  /** Absent in the child host, whose `orivon.fetch` rejects `unavailable`. */
  makeFetch?: (open: MainWorldBridge['fetchOpen']) => (input: unknown, init?: unknown) => Promise<unknown>
}

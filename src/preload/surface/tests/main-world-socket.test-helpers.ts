// Shared fixtures for main-world-socket.test.ts and main-world-socket-udp.
// test.ts (split out of one file that exceeded docs/development/
// code-guidelines.md's 800-line test limit -- the UDP describe block moved
// out whole, since it is the one concern in that file with no TCP-socket
// dependency). Not *.test.ts, so vitest does not collect it as its own suite.

import { packDatagrams, unpackDatagrams } from '../../../shared/datagram-batch.js'
import vm from 'node:vm'
import { installOrivon as installLast } from '../main-world-socket.js'
import { SURFACE_BUILDERS } from '../main-world-install.js'
import type {
  MainWorldBareWorkerBridge, MainWorldBridge, MainWorldDatagram, MainWorldDirectoryBridge, MainWorldFileBridge, MainWorldServerBridge,
  MainWorldSocketBridge, MainWorldUdpBridge, MainWorldWebContextBridge, SurfaceBuilders
} from '../main-world-bridges.js'
import type { OrivonErrorCode } from '../../../contracts/errors.js'
import type { BindScope } from '../../../contracts/capability-api.js'
import type { BarePaths, SecureListenOptions } from '../../../contracts/index.js'
import type { FileStat, SendRefusal } from '../../../contracts/handles.js'
import type { ResponseEnvelope } from '../../../contracts/ipc.js'

export const LIMITS = {
  readWindowBytes: 1_000, writeWindowBytes: 1_000,
  inboundDatagramWindow: 8, outboundDatagramWindow: 4
}

/**
 * main-world-socket.ts's own extension-refusal check (main-world-socket-
 * extension-filter.test.ts) means a wrapped orivon.* method now refuses any
 * caller it cannot attribute to page code -- a plain Vitest test file's own
 * frame is `file://...`, neither page nor extension code, so it refuses by
 * default (fail-closed) exactly like an untraceable caller in a real
 * browser would. `pageFrame` is a function whose OWN compiled source is
 * permanently attributed to an `https:` URL (V8 attributes a frame to
 * where its code was DEFINED, not where it is invoked from -- confirmed
 * empirically against this repo's actual Error.captureStackTrace/
 * prepareStackTrace usage, including across an `await`, where only the
 * synchronous call chain at the moment of the call matters). Every
 * pre-existing test in this suite that exercises a built orivon.* method
 * and expects it to succeed reads `asPage(target.orivon)` instead of
 * `target.orivon`, so its calls run the way a real page's own script's
 * would -- this is what the extension-filter feature's own brief calls
 * "code whose frames you control".
 */
const pageFrame = new vm.Script('(fn) => fn()', { filename: 'https://orivon-test.example/app.js' }).runInThisContext() as <T>(fn: () => T) => T

/**
 * A FRESH plain-object copy of `value`, never a `Proxy` over it: every
 * namespace `installOrivon` exposes is frozen (non-configurable,
 * non-writable), and a `Proxy`'s `get` trap is required to return the
 * SAME value as a frozen data property's real one -- returning a wrapped
 * substitute throws `TypeError: 'get' on proxy...` (found running this
 * exact change against this exact suite). Building a separate object graph
 * instead has no such invariant to violate. A test that asserts freezing
 * itself (`Object.isFrozen`, or that overwriting a method throws) reads the
 * real `target.orivon`, never this copy, for the same reason.
 */
export function asPage<T> (value: T): T {
  if (typeof value !== 'object' || value === null) return value
  const out: Record<PropertyKey, unknown> = {}
  for (const key of Reflect.ownKeys(value)) {
    const member = (value as Record<PropertyKey, unknown>)[key]
    out[key] = typeof member === 'function'
      ? (...args: unknown[]) => pageFrame(() => Reflect.apply(member as (...a: unknown[]) => unknown, value, args))
      : asPage(member)
  }
  return out as T
}

/** A fake SocketPort-shaped bridge result -- everything main-world-socket.ts needs from bridge.netConnect(). */
export function fakeSocketBridgeResult (): {
  id: string, remoteAddress: string, remotePort: number, localAddress: string, localPort: number
  onData: (cb: (chunk: Uint8Array) => void) => void
  onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  reportConsumed: (n: number) => void
  write: (chunk: Uint8Array) => Promise<void>
  endWrite: () => Promise<void>
  abortWrite: () => void
  onFatal: (cb: (code: OrivonErrorCode) => void) => void
  closed: Promise<void>
  close: () => Promise<void>
  setNoDelay: (on: boolean) => Promise<void>
  setKeepAlive: (on: boolean, ms?: number) => Promise<void>
  emitData: (chunk: Uint8Array) => void
  emitReadEnd: (code?: OrivonErrorCode, platformCode?: string) => void
  emitFatal: (code: OrivonErrorCode) => void
  written: Uint8Array[]
  writeCalls: Array<{ resolve: () => void, reject: (e: unknown) => void }>
  reportConsumedCalls: number[]
  endWriteCalls: number
  abortWriteCalls: number
  closeCalls: number
} {
  let dataCb: ((chunk: Uint8Array) => void) | undefined
  let readEndCb: ((code: OrivonErrorCode | undefined, platformCode?: string) => void) | undefined
  let fatalCb: ((code: OrivonErrorCode) => void) | undefined
  const written: Uint8Array[] = []
  const writeCalls: Array<{ resolve: () => void, reject: (e: unknown) => void }> = []
  const reportConsumedCalls: number[] = []
  let closedResolve: () => void = () => {}
  const closed = new Promise<void>((resolve) => { closedResolve = resolve })
  const state = { endWriteCalls: 0, abortWriteCalls: 0, closeCalls: 0 }

  return {
    id: 'h1', remoteAddress: '93.184.216.34', remotePort: 443, localAddress: '10.0.0.5', localPort: 1234,
    onData: (cb) => { dataCb = cb },
    onReadEnd: (cb) => { readEndCb = cb },
    reportConsumed: (n) => { reportConsumedCalls.push(n) },
    write: async (chunk) => {
      written.push(chunk)
      return await new Promise((resolve, reject) => { writeCalls.push({ resolve, reject }) })
    },
    endWrite: async () => { state.endWriteCalls++ },
    abortWrite: () => { state.abortWriteCalls++ },
    onFatal: (cb) => { fatalCb = cb },
    closed,
    close: async () => { state.closeCalls++; closedResolve() },
    setNoDelay: async () => {},
    setKeepAlive: async () => {},
    emitData: (chunk) => { dataCb?.(chunk) },
    emitReadEnd: (code, platformCode) => { readEndCb?.(code, platformCode) },
    emitFatal: (code) => { fatalCb?.(code) },
    written,
    writeCalls,
    reportConsumedCalls,
    get endWriteCalls () { return state.endWriteCalls },
    get abortWriteCalls () { return state.abortWriteCalls },
    get closeCalls () { return state.closeCalls }
  }
}

/** A fake `bridge.fsOpen()` result -- everything `buildFile` (main-world-socket.ts) needs. */
export function fakeFileBridgeResult (overrides: Partial<MainWorldFileBridge> = {}): MainWorldFileBridge {
  return {
    id: 'f1',
    name: 'f1.bin',
    read: async () => new Uint8Array([1, 2, 3]),
    write: async () => 3,
    stat: async () => ({ size: 3, isFile: true, isDirectory: false, mtimeMs: 0 }),
    truncate: async () => {},
    sync: async () => {},
    close: async () => {},
    ...overrides
  }
}

/** A fake `bridge.webOpenContext()` result (ADR-0019) -- everything `buildWebContext` (main-world-socket.ts) needs. */
export function fakeWebContextBridgeResult (overrides: Partial<MainWorldWebContextBridge> = {}): MainWorldWebContextBridge {
  return {
    id: 'ctx1',
    origin: 'https://example.com',
    closed: new Promise(() => {}),
    evaluate: async () => 'https://example.com',
    close: async () => {},
    ...overrides
  }
}

/** A fake `bridge.fsUserSelectedDirectory()` result (A195) -- everything `buildDirectory` (main-world-socket.ts) needs. */
export function fakeDirectoryBridgeResult (overrides: Partial<MainWorldDirectoryBridge> = {}): MainWorldDirectoryBridge {
  return {
    id: 'd1',
    readdir: async () => ['a.txt'],
    rmdir: async () => {},
    stat: async () => ({ size: 0, isFile: false, isDirectory: true, mtimeMs: 0 }),
    mkdir: async () => {},
    rm: async () => {},
    rename: async () => {},
    readFile: async () => new Uint8Array([1, 2, 3]),
    writeFile: async () => {},
    open: async () => fakeFileBridgeResult(),
    watch: async () => ({ id: 'w1', closed: new Promise<void>(() => {}), next: async () => ({ changes: [], done: true }), close: async () => {} }),
    close: async () => {},
    ...overrides
  }
}

export function fakeBridge (
  netConnectResult: ReturnType<typeof fakeSocketBridgeResult>,
  udpResult?: ReturnType<typeof fakeUdpBridgeResult>,
  fsSync: (op: string, args: unknown[]) => ResponseEnvelope<unknown> = () => ({ id: '', ok: true, result: new Uint8Array() }),
  netConnectSecureResult: ReturnType<typeof fakeSocketBridgeResult> = fakeSocketBridgeResult(),
  serverResult?: ReturnType<typeof fakeServerBridgeResult>
): {
  appManifest: () => Promise<unknown>, appGrants: () => Promise<unknown>
  appRequestGrant: (request: { capability: string, patterns?: readonly string[] }) => Promise<boolean>
  appOnOpenUrl: (listener: (url: string) => void) => () => void
  appRequestSchemeHandler: (scheme: string) => Promise<boolean>, appIsSchemeHandler: (scheme: string) => Promise<boolean>
  appClientId: () => Promise<string>
  integrationsInstalled: MainWorldBridge['integrationsInstalled']
  integrationsInstall: MainWorldBridge['integrationsInstall']
  appSetProgress: (value: number | 'busy' | null) => Promise<void>, appOpenDevTools: () => Promise<boolean>
  fsReadFile: (path: string) => Promise<Uint8Array>, fsWriteFile: (path: string, data: Uint8Array) => Promise<void>
  fsSync: (op: string, args: unknown[]) => ResponseEnvelope<unknown>
  fsMkdir: (path: string, opts?: { recursive?: boolean }) => Promise<void>
  fsReaddir: (path: string) => Promise<readonly string[]>
  fsRmdir: (path: string) => Promise<void>
  fsUtimes: (path: string, atimeMs?: number, mtimeMs?: number) => Promise<void>
  fsChmod: (path: string, mode: number) => Promise<void>
  fsStat: (path: string) => Promise<FileStat>
  fsRm: (path: string, opts?: { recursive?: boolean }) => Promise<void>
  fsRename: (from: string, to: string) => Promise<void>
  fsOpen: (path: string, flags: string) => Promise<MainWorldFileBridge>
  fsUserSelected: (opts?: { multiple?: boolean }) => Promise<readonly MainWorldFileBridge[]>
  fsUserSelectedDirectory: () => Promise<MainWorldDirectoryBridge | null>
  idPublicKey: (curve: string) => Promise<Uint8Array>, idSign: (curve: string, payload: Uint8Array) => Promise<Uint8Array>
  secretsAvailable: () => Promise<boolean>
  secretsEncrypt: (plaintext: Uint8Array) => Promise<Uint8Array>
  secretsDecrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>
  trustWebsiteScore: (address: string) => Promise<{ provider: string | null, level: 1 | 2 | 3 | 4 | null }>
  trustMark: (of: string) => Promise<{ graded: 'web3' | 'web25' | 'web2' | 'unscored', level?: 1 | 2 | 3 | 4, provider?: string }>
  webOpenContext: (opts: { origin: string, width?: number, height?: number }) => Promise<MainWorldWebContextBridge>
  webSetEmbedScript: (source: string) => Promise<void>
  netConnect: (opts: { host: string, port: number }, onAbandon?: (listener: () => void) => void) => Promise<ReturnType<typeof fakeSocketBridgeResult>>
  netConnectSecure: (opts: { host: string, port: number }, onAbandon?: (listener: () => void) => void) => Promise<ReturnType<typeof fakeSocketBridgeResult>>
  netUdpBind: (opts: { port: number, scope?: BindScope }) => Promise<MainWorldUdpBridge>
  netListen: (opts: { port: number, scope?: BindScope }) => Promise<MainWorldServerBridge>
  netListenSecure: (opts: SecureListenOptions) => Promise<MainWorldServerBridge>
  netLookup: (opts: { hostname: string }) => Promise<ReadonlyArray<{ address: string, family: 'IPv4' | 'IPv6' }>>
  useRequest: (codes: readonly string[], groups?: readonly string[]) => Promise<ReadonlyArray<{ code: string, functions: readonly string[] } | null>>
  useCall: (code: string, fn: string, args: readonly unknown[], onAbandon?: (listener: () => void) => void) => Promise<unknown>
  useStream: MainWorldBridge['useStream']
  payRequest: MainWorldBridge['payRequest']
  fetchOpen: MainWorldBridge['fetchOpen']
  bareVersions: { readonly bare: string } | null
  bareRun: (entry: string, args?: readonly string[]) => Promise<MainWorldBareWorkerBridge>
  barePaths: () => Promise<BarePaths>
  netResolve: () => Promise<readonly never[]>
  netLocalAddresses: () => Promise<ReadonlyArray<{ address: string, family: 'IPv4' | 'IPv6' }>>
} {
  return {
    appManifest: async () => ({ orivonApiVersion: 0 }),
    appGrants: async () => [],
    appRequestGrant: async () => true,
    appOnOpenUrl: () => () => {},
    appRequestSchemeHandler: async () => false,
    appIsSchemeHandler: async () => false,
    appClientId: async () => 'ab'.repeat(32),
    integrationsInstalled: async () => [],
    integrationsInstall: async () => 'refused',
    appSetProgress: async () => {},
    appOpenDevTools: async () => false,
    fsReadFile: async () => new Uint8Array(),
    fsWriteFile: async () => {},
    fsSync,
    fsMkdir: async () => {},
    fsReaddir: async () => [],
    fsRmdir: async () => {},
    fsUtimes: async () => {},
    fsChmod: async () => {},
    fsStat: async () => ({ size: 0, isFile: true, isDirectory: false, mtimeMs: 0 }),
    fsRm: async () => {},
    fsRename: async () => {},
    fsOpen: async () => fakeFileBridgeResult(),
    // Present so this fake still satisfies installOrivon's bridge shape --
    // main-world-socket-fs.test.ts is the one that drives fs.userSelected
    // specifically; every other caller here only needs fsOpen.
    fsUserSelected: async () => [fakeFileBridgeResult()],
    // Same story, one level down (A195) -- main-world-socket-fs.test.ts's
    // own folder-shape tests are the ones that drive this directly.
    fsUserSelectedDirectory: async () => fakeDirectoryBridgeResult(),
    idPublicKey: async () => new Uint8Array(),
    idSign: async () => new Uint8Array(),
    // Present so this fake still satisfies installOrivon's bridge shape --
    // no test in this file drives orivon.secrets.
    secretsAvailable: async () => false,
    secretsEncrypt: async () => new Uint8Array(),
    secretsDecrypt: async () => new Uint8Array(),
    trustWebsiteScore: async () => ({ provider: null, level: null }),
    trustMark: async () => ({ graded: 'unscored' }),
    // Present so this fake still satisfies installOrivon's bridge shape --
    // no test in this file drives web.openContext (main-world-socket-web.
    // test.ts, this lane's own sibling, does).
    webOpenContext: async () => fakeWebContextBridgeResult(),
    webSetEmbedScript: async () => {},
    netConnect: async (_opts) => netConnectResult,
    // A SEPARATE fake result by default (its own fakeSocketBridgeResult(),
    // not netConnectResult) -- reusing the same one would let a bug that
    // called bridge.netConnect instead of bridge.netConnectSecure pass
    // silently, since both fields would then resolve to an identical object.
    netConnectSecure: async (_opts) => netConnectSecureResult,
    netUdpBind: async (_opts) => udpResult ?? fakeUdpBridgeResult(),
    netListen: async (_opts) => serverResult ?? fakeServerBridgeResult(),
    netListenSecure: async (_opts) => serverResult ?? fakeServerBridgeResult(),
    // Present so this fake still satisfies installOrivon's bridge shape --
    // no test in this file drives net.lookup (main-world-lookup.test.ts,
    // this lane's own sibling, does).
    netLookup: async () => [],
    netResolve: async () => [],
    netLocalAddresses: async () => [],
    // Present so this fake satisfies the bridge shape; main-world-socket-bare.test.ts drives orivon.bare.
    bareVersions: null,
    bareRun: async () => { throw new Error('bare.run is not stubbed') },
    barePaths: async () => ({ root: '/', separator: '/' }),
    // Present so this fake satisfies the bridge shape; main-world-socket-use.test.ts drives orivon.use.
    useRequest: async (codes) => codes.map(() => null),
    useCall: async () => undefined,
    useStream: () => ({ next: async () => ({ done: true, value: undefined }), cancel: () => {} }),
    // Present so this fake satisfies the bridge shape; main-world-socket-pay.test.ts drives orivon.pay.
    payRequest: async () => { throw new Error('this fake has no payment') },
    // Present so this fake satisfies the bridge shape; main-world-fetch.test.ts drives orivon.fetch.
    fetchOpen: async () => { throw new Error('this fake has no fetch') }
  }
}

/** A MainWorldUdpBridge double whose callbacks the test drives by hand. `sent` is every datagram however it was sent; `batches` how many went together. */
export function fakeUdpBridgeResult (): MainWorldUdpBridge & {
  emit: (datagram: MainWorldDatagram) => void
  emitDropped: (inbound: number, outbound: number) => void
  emitRefusal: (refusal: SendRefusal) => void
  emitEnd: (code?: OrivonErrorCode) => void
  emitFatal: (code: OrivonErrorCode) => void
  /** Several at once, packed as the broker packs them. */
  emitMany: (datagrams: readonly MainWorldDatagram[]) => void
  emitSettled: (count: number) => void
  readonly sent: MainWorldDatagram[]
  readonly batches: number[]
  readonly consumed: Array<{ datagrams: number, bytes: number }>
} {
  let onDatagram: (d: MainWorldDatagram) => void = () => {}
  let onDatagrams: (data: Uint8Array, peers: readonly string[]) => void = () => {}
  let onSettled: (count: number) => void = () => {}
  let onDropped: (i: number, o: number) => void = () => {}
  let onRefusal: (r: SendRefusal) => void = () => {}
  let onReadEnd: (code: OrivonErrorCode | undefined) => void = () => {}
  let onFatal: (code: OrivonErrorCode) => void = () => {}
  const sent: MainWorldDatagram[] = []
  const batches: number[] = []
  const consumed: Array<{ datagrams: number, bytes: number }> = []
  return {
    id: 'u1',
    localAddress: '0.0.0.0',
    localPort: 6881,
    onDatagram: (cb) => { onDatagram = cb },
    onDatagrams: (cb) => { onDatagrams = cb },
    onSettled: (cb) => { onSettled = cb },
    onReadEnd: (cb) => { onReadEnd = cb },
    onDropped: (cb) => { onDropped = cb },
    onRefusal: (cb) => { onRefusal = cb },
    onFatal: (cb) => { onFatal = cb },
    reportConsumed: (datagrams, bytes) => { consumed.push({ datagrams, bytes }) },
    send: async (datagram) => { sent.push(datagram) },
    sendMany: (data, peers, count) => {
      const datagrams = unpackDatagrams({ data, peers }) ?? []
      if (datagrams.length !== count) throw new Error(`a batch of ${datagrams.length} said it had ${count}`)
      batches.push(count)
      sent.push(...datagrams.map((datagram) => ({ ...datagram, data: datagram.data.slice(), family: datagram.address.includes(':') ? 'IPv6' as const : 'IPv4' as const })))
    },
    joinGroup: async () => {},
    leaveGroup: async () => {},
    setMulticastInterface: async () => {},
    setMulticastLoopback: async () => {},
    closed: new Promise<void>(() => {}),
    close: async () => {},
    emit: (datagram) => { onDatagram(datagram) },
    emitMany: (datagrams) => { const { data, peers } = packDatagrams(datagrams); onDatagrams(data, peers) },
    emitSettled: (count) => { onSettled(count) },
    emitDropped: (inbound, outbound) => { onDropped(inbound, outbound) },
    emitRefusal: (refusal) => { onRefusal(refusal) },
    emitEnd: (code) => { onReadEnd(code) },
    emitFatal: (code) => { onFatal(code) },
    sent,
    batches,
    consumed
  }
}

/** A MainWorldServerBridge double whose callbacks the test drives by hand -- ./fakeUdpBridgeResult's counterpart for net.listen (A114, d-0028). */
export function fakeServerBridgeResult (): MainWorldServerBridge & {
  emitConnection: (socket: MainWorldSocketBridge) => void
  emitEnd: (code?: OrivonErrorCode) => void
  readonly reportAcceptedCalls: number
  readonly closeCalls: number
} {
  let onConnection: (socket: MainWorldSocketBridge) => void = () => {}
  let onReadEnd: (code: OrivonErrorCode | undefined) => void = () => {}
  const state = { reportAcceptedCalls: 0, closeCalls: 0 }
  return {
    id: 's1',
    localAddress: '0.0.0.0',
    localPort: 6881,
    onConnection: (cb) => { onConnection = cb },
    onReadEnd: (cb) => { onReadEnd = cb },
    reportAccepted: () => { state.reportAcceptedCalls++ },
    closed: new Promise<void>(() => {}),
    close: async () => { state.closeCalls++ },
    emitConnection: (socket) => { onConnection(socket) },
    emitEnd: (code) => { onReadEnd(code) },
    get reportAcceptedCalls () { return state.reportAcceptedCalls },
    get closeCalls () { return state.closeCalls }
  }
}

export async function tick (times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

/** The slot the installers share, as it stands once every builder has run over a fresh target. */
export function surfaceBuilders (limits: Parameters<typeof installLast>[1] = LIMITS): SurfaceBuilders {
  const target = {}
  for (const install of SURFACE_BUILDERS) install(limits, target)
  return (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
}

/** The installers as a preload runs them: the builders, then the one that builds `orivon`. */
export function installOrivon (...[bridge, limits, target = {}, attributeCallers]: Parameters<typeof installLast>): void {
  for (const install of SURFACE_BUILDERS) install(limits, target, attributeCallers)
  installLast(bridge, limits, target, attributeCallers)
}

/** A function expression that does what installOrivon above does from the installers' own source text, for a realm that shares nothing with this one. */
export function installerSource (): string {
  return `function (bridge, limits, target, attributeCallers) {
    for (const install of [${SURFACE_BUILDERS.map((install) => install.toString()).join(', ')}]) install(limits, target, attributeCallers)
    ;(${installLast.toString()})(bridge, limits, target, attributeCallers)
  }`
}

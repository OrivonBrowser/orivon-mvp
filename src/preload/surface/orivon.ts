import { contextBridge, ipcRenderer } from 'electron'
import { SYNC_CONTROL_CHANNEL, type SyncTurn } from '../../main/channels.js'
import { installOrivon } from './main-world-socket.js'
import { releaseSurfaceBuilders, SURFACE_BUILDERS } from './main-world-install.js'
import type { MainWorldDirectoryBridge, MainWorldFileBridge } from './main-world-bridges.js'
import { call, TIMEOUT_MS } from './control-call.js'
import { barePathsBridge, bareRunBridge, readBareVersions } from './bare.js'
import { fetchOpen } from './fetch.js'
import { watchFolder } from './folder-watch.js'
import { netConnectBridge, netConnectSecureBridge, netListenBridge, netListenSecureBridge, netLocalAddressesBridge, netLookupBridge, netResolveBridge, netUdpBindBridge } from './net.js'
import { appIsSchemeHandler, appOnOpenUrl, appRequestSchemeHandler } from './open-url.js'
import { payRequestBridge } from './pay.js'
import { useCallBridge, useRequestBridge, useStreamBridge } from './use.js'
import { appOpenDevTools, appSetProgress } from './tab-marks.js'
import { webOpenContextBridge } from './web.js'
import type { MainWorldWebContextBridge } from './web.js'
import type { MainWorldBridge } from './main-world-bridges.js'
import type { CapabilityRequest, DirectoryEntry, FileStat, Grant, InstallOutcome, InstallRequest, InstalledPackage, Manifest, MarkResult, OrivonErrorCode, WebsiteScore } from '../../contracts/index.js'
import { LIMITS } from '../../contracts/index.js'
import type { ResponseEnvelope } from '../../contracts/ipc.js'
import { toOrivonError } from '../orivon-error.js'

// The real orivon.* surface, shared by preload/app.ts and preload/newtab.ts's
// fallback branch. See README.md's Design notes section for why this file
// is shaped the way it is (the two-world split, the CONTROL_CHANNEL import
// source, what is and isn't wired yet, and how it splits across
// ./control-call.ts and ./net.ts).
//
// Nothing below hands the page anything but a Promise-returning closure,
// with ONE exception -- ADR-0016's synchronous fs calls,
// still never touching `ipcRenderer` directly from the PAGE (it stays a
// plain proxied closure, exactly like every other method here; only this
// preload script's own `fsSyncEnvelope` touches `ipcRenderer.
// sendSync` itself). `./control-call.ts`'s `call()` is the only thing that
// touches `ipcRenderer.invoke` (the raw MessagePortMain/ipcRenderer never
// crossing into the main world is this whole directory's rule, not just
// this file's); each method's own timeout budget lives there too.
// net.listen's and net.listenSecure's own bridge closures (netListenBridge, netListenSecureBridge) live in ./net.ts
// alongside net.connect/net.udpBind/net.lookup's, for the same reason.
//
// `exposeFallback()` below is fail-closed -- why: README.md's Design notes.

async function appManifest (): Promise<Manifest> { return await call('app.manifest', undefined, TIMEOUT_MS.metadata) }
async function appGrants (): Promise<readonly Grant[]> { return await call('app.grants', undefined, TIMEOUT_MS.metadata) }
/**
 * `request.patterns` is flattened the same way `surface/net.ts`'s
 * `setKeepAlive`'s `initialDelayMs` is: `exactOptionalPropertyTypes` treats an
 * explicit `patterns: undefined` as different from the key being absent, and
 * only the absent form means "whatever the manifest already declares"
 * (request-grant.ts's own contract) once it reaches the broker.
 */
async function appRequestGrant (request: CapabilityRequest): Promise<boolean> {
  const payload = request.patterns === undefined
    ? { capability: request.capability }
    : { capability: request.capability, patterns: request.patterns }
  return await call('app.requestGrant', payload, TIMEOUT_MS.grant)
}
/** The clientId lookup can read the machine's identifier on its first call, so it has `secrets`' budget, not `metadata`'s. */
async function appClientId (): Promise<string> { return await call('app.clientId', undefined, TIMEOUT_MS.secrets) }
async function integrationsInstalled (): Promise<readonly InstalledPackage[]> { return await call('integrations.installed', undefined, TIMEOUT_MS.metadata) }
async function integrationsInstall (request: InstallRequest): Promise<InstallOutcome> {
  if (typeof request !== 'object' || request === null) throw toOrivonError('invalid', { message: 'orivon.integrations.install requires { address, sha256, package? }' })
  // Each field read once into a plain object, so a getter or a Proxy the page passed in runs here and never in the browser.
  const { address, sha256, package: name } = request
  return await call('integrations.install', { request: name === undefined ? { address, sha256 } : { address, sha256, package: name } }, TIMEOUT_MS.integrationsInstall)
}
async function fsReadFile (path: string): Promise<Uint8Array> { return await call('fs.readFile', { path }, TIMEOUT_MS.fs) }
async function fsWriteFile (path: string, data: Uint8Array): Promise<void> {
  await call('fs.writeFile', { path, data }, TIMEOUT_MS.fs)
}

// The extended fs surface. No main-world stream wrapping
// needed -- exactly fs.readFile/writeFile's own reasoning above -- so these
// four are wired the same way, reaching `call()` directly rather than
// through the executeInMainWorld dance net.connect needs.
//
// `opts?.recursive` is flattened to a bare `recursive` field (never an
// object holding it) on the wire: `exactOptionalPropertyTypes` treats an
// explicit `recursive: undefined` as different from omitting the key
// entirely, exactly like `setKeepAlive`'s `initialDelayMs` above -- so the
// key is included only when the caller actually passed one.
async function fsMkdir (path: string, opts?: { recursive?: boolean }): Promise<void> {
  const payload = opts?.recursive === undefined ? { path } : { path, recursive: opts.recursive }
  await call('fs.mkdir', payload, TIMEOUT_MS.fs)
}
// `kinds` is sent only when asked for, so the answer for a plain `readdir` is unchanged.
async function fsReaddir (path: string, kinds?: boolean): Promise<readonly string[] | readonly DirectoryEntry[]> {
  return await call('fs.readdir', kinds === true ? { path, kinds } : { path }, TIMEOUT_MS.fs)
}
async function fsRmdir (path: string): Promise<void> { await call('fs.rmdir', { path }, TIMEOUT_MS.fs) }
// Only the dates the caller gave cross, for the reason `recursive` above crosses only when given.
async function fsUtimes (path: string, atimeMs?: number, mtimeMs?: number): Promise<void> {
  await call('fs.utimes', { path, ...(atimeMs === undefined ? {} : { atimeMs }), ...(mtimeMs === undefined ? {} : { mtimeMs }) }, TIMEOUT_MS.fs)
}
async function fsChmod (path: string, mode: number): Promise<void> { await call('fs.chmod', { path, mode }, TIMEOUT_MS.fs) }
async function fsStat (path: string): Promise<FileStat> { return await call('fs.stat', { path }, TIMEOUT_MS.fs) }
async function fsRm (path: string, opts?: { recursive?: boolean }): Promise<void> {
  const payload = opts?.recursive === undefined ? { path } : { path, recursive: opts.recursive }
  await call('fs.rm', payload, TIMEOUT_MS.fs)
}
async function fsRename (from: string, to: string): Promise<void> { await call('fs.rename', { from, to }, TIMEOUT_MS.fs) }

/** `fs.open`'s CONTROL_CHANNEL reply -- deliberately just an id, matching surface/net.ts's own SocketDescriptor: `read`/`write`/... are built below as plain proxied closures, not carried across this call. */
interface FsHandleDescriptor { readonly id: string }

/** A file handle's reply: its id and its basename (`FileHandle.name`). */
interface FsFileDescriptor extends FsHandleDescriptor { readonly name: string }

/**
 * `orivon.fs.open` (A184). No port and no stream crosses here --
 * `readable`/`writable` have no CONTROL_CHANNEL case, so the object below is
 * narrower than `FileHandle` (contracts/handles.ts), and the main world
 * builds both streams from `read`/`write` (main-world-files.ts's `buildFile`).
 */
/**
 * Wraps an already-opened handle's `id` into the closures `fsOpen` and
 * `fsUserSelected` both need -- identical wiring either way, since a picked
 * file's handle lands in the SAME broker-side registry `fs.open`'s own does
 * (fs-handle-wrapper.ts: one `FailableFileHandle` shape, shared) and the
 * same fs.read/write/fstat/truncate/sync/close cases serve both (Rule 3:
 * one implementation, not two copies of this object literal).
 */
function buildFileBridge ({ id, name }: FsFileDescriptor): MainWorldFileBridge {
  return {
    id,
    name,
    read: async (opts) => await call('fs.read', { id, position: opts.position, length: opts.length }, TIMEOUT_MS.fs),
    write: async (opts) => await call('fs.write', { id, position: opts.position, data: opts.data }, TIMEOUT_MS.fs),
    stat: async () => await call('fs.fstat', { id }, TIMEOUT_MS.fs),
    truncate: async (length) => { await call('fs.truncate', { id, length }, TIMEOUT_MS.fs) },
    sync: async () => { await call('fs.sync', { id }, TIMEOUT_MS.fs) },
    close: async () => { await call('fs.close', { id }, TIMEOUT_MS.fs) }
  }
}

async function fsOpen (path: string, flags: string): Promise<MainWorldFileBridge> {
  return buildFileBridge(await call<FsFileDescriptor>('fs.open', { path, flags }, TIMEOUT_MS.fs))
}

/**
 * A person choosing in an OS picker, like one deciding at a grant prompt,
 * has no natural bound; `fs`'s disk-I/O budget cut them off mid-choice.
 */
const PICKER_TIMEOUT_MS = TIMEOUT_MS.grant

/**
 * `orivon.fs.userSelected` pops a native OS dialog, which Electron shows
 * with no gesture requirement of its own -- unchecked, a page could pop
 * one on load, unprompted, or hundreds of them at once. Checked HERE, in
 * the isolated world, BEFORE `call()` ever sends the IPC: no activation
 * means 'denied' with NO DIALOG SHOWN, not a broker-side refusal after the
 * native picker has already appeared. `navigator.userActivation` is a real
 * DOM API the isolated world shares with the page's own document --
 * contextIsolation gives each world its own JavaScript state, not its own
 * `navigator` -- so a transient click or keypress in the page turns this on for the same
 * task the page's own event handler is running in, exactly like every
 * other `navigator.userActivation` consumer.
 */
function requireUserActivation (): void {
  if (navigator.userActivation?.isActive !== true) {
    throw toOrivonError('denied', { message: 'orivon.fs.userSelected needs a user gesture (a click or keypress) to show a picker' })
  }
}

/** `orivon.fs.userSelected`'s FILE shape (A194, d-0032). `exposeOrivon`'s own `bridge.fsUserSelected` reaches here; `fsUserSelectedDirectory` below is its `{ directory: true }` counterpart (A195). */
async function fsUserSelected (opts?: { multiple?: boolean }): Promise<readonly MainWorldFileBridge[]> {
  requireUserActivation()
  const descriptors = await call<readonly FsFileDescriptor[]>('fs.userSelected', opts ?? {}, PICKER_TIMEOUT_MS)
  return descriptors.map(buildFileBridge)
}

/**
 * `buildFileBridge`'s own `DirectoryHandle` counterpart (A195, closing
 * A194) -- every member is a plain request/reply round trip over the
 * `fs.dir*` control methods transport/dispatch/fs.ts now wires, so this needs no
 * main-world stream wrapping, exactly like `buildFileBridge` above. `open`
 * resolves through `fs.dirOpen`, then reuses `buildFileBridge` on the id it
 * returns -- the SAME file-handle mechanism `fs.open`/`fs.userSelected`'s
 * file shape already use, not a second one.
 */
function buildDirectoryBridge (id: string): MainWorldDirectoryBridge {
  return {
    id,
    readdir: async (path, kinds) => await call('fs.dirReaddir', { id, ...(path === undefined ? {} : { path }), ...(kinds === true ? { kinds } : {}) }, TIMEOUT_MS.fs),
    rmdir: async (path) => { await call('fs.dirRmdir', { id, path }, TIMEOUT_MS.fs) },
    stat: async (path) => await call('fs.dirStat', path === undefined ? { id } : { id, path }, TIMEOUT_MS.fs),
    mkdir: async (path, opts) => {
      await call('fs.dirMkdir', opts?.recursive === undefined ? { id, path } : { id, path, recursive: opts.recursive }, TIMEOUT_MS.fs)
    },
    rm: async (path, opts) => {
      await call('fs.dirRm', opts?.recursive === undefined ? { id, path } : { id, path, recursive: opts.recursive }, TIMEOUT_MS.fs)
    },
    rename: async (from, to) => { await call('fs.dirRename', { id, from, to }, TIMEOUT_MS.fs) },
    readFile: async (path) => await call('fs.dirReadFile', { id, path }, TIMEOUT_MS.fs),
    writeFile: async (path, data) => { await call('fs.dirWriteFile', { id, path, data }, TIMEOUT_MS.fs) },
    open: async (path, flags) => {
      return buildFileBridge(await call<FsFileDescriptor>('fs.dirOpen', { id, path, flags }, TIMEOUT_MS.fs))
    },
    watch: async (opts) => await watchFolder(id, opts),
    close: async () => { await call('fs.close', { id }, TIMEOUT_MS.fs) }
  }
}

/** `orivon.fs.userSelected`'s FOLDER shape (A195). `null` on a cancelled pick, matching capability-api.ts's own folder cancel contract -- never a rejection. */
async function fsUserSelectedDirectory (): Promise<MainWorldDirectoryBridge | null> {
  requireUserActivation()
  const descriptor = await call<FsHandleDescriptor | null>('fs.userSelected', { directory: true }, PICKER_TIMEOUT_MS)
  return descriptor === null ? null : buildDirectoryBridge(descriptor.id)
}

/** What the browser's last answer said the next synchronous call must show (../../broker/transport/sync-turns.ts). */
let syncTicket: string | undefined

/**
 * ADR-0016's synchronous calls. `ipcRenderer.sendSync` blocks THIS
 * RENDERER until ../../broker/transport/sync-fs.ts's main-process handler
 * replies -- the required behaviour, not a bug, so this deliberately has no
 * timeout wrapper the way `call()` above does: a timeout on a call that
 * cannot be cancelled could only ever lie about a reply that has not
 * arrived yet, and `sync-fs.ts`'s own header explains why nothing on this
 * path may suspend in the first place.
 *
 * RETURNS THE ENVELOPE, NEVER THROWS -- unlike every other method here.
 * Found live (a real Electron launch, not a unit test): a plain object
 * THROWN across `contextBridge`'s function-proxy boundary crosses back as a
 * generic `Error` with only `.message` intact, `.code` silently dropped --
 * a resolved return value does not go through that same handling and
 * crosses as plain data, intact (confirmed by the same launch: a successful
 * read's bytes arrived correctly before this fix). So this function crosses
 * the envelope as data, and whichever caller sits on the SAME side the
 * throw needs to happen on builds the real `OrivonError` there:
 * `../main-world-socket.ts`'s `installOrivon` does this for the
 * `executeInMainWorld` path (see its `syncCall`, reusing its own
 * `toOrivonError`). `exposeFallback` below never calls this: its own
 * `readFileSync` refuses before touching `ipcRenderer` at all, and it has
 * no synchronous twin.
 */
function fsSyncEnvelope (op: string, args: unknown[]): ResponseEnvelope<unknown> {
  // The first call of a document has no ticket yet, or its predecessor's: it is told the right one and made again.
  for (let attempt = 0; attempt < 3; attempt++) {
    const turn = ipcRenderer.sendSync(SYNC_CONTROL_CHANNEL, { op, args }, syncTicket) as SyncTurn
    syncTicket = turn.ticket
    if (turn.answer !== undefined) return turn.answer
  }
  return { id: '', ok: false, code: 'internal', message: 'the browser took no synchronous call' }
}

async function idPublicKey (curve: string): Promise<Uint8Array> { return await call('id.publicKey', { curve }, TIMEOUT_MS.id) }
async function idSign (curve: string, payload: Uint8Array): Promise<Uint8Array> {
  return await call('id.sign', { curve, payload }, TIMEOUT_MS.id)
}

async function secretsAvailable (): Promise<boolean> { return await call('secrets.available', undefined, TIMEOUT_MS.secrets) }
async function secretsEncrypt (plaintext: Uint8Array): Promise<Uint8Array> {
  return await call('secrets.encrypt', { plaintext }, TIMEOUT_MS.secrets)
}
async function secretsDecrypt (ciphertext: Uint8Array): Promise<Uint8Array> {
  return await call('secrets.decrypt', { ciphertext }, TIMEOUT_MS.secrets)
}

async function trustWebsiteScore (address: string): Promise<WebsiteScore> {
  return await call('trust.websiteScore', { address }, TIMEOUT_MS.trust)
}

async function trustMark (of: string): Promise<MarkResult> {
  return await call('trust.mark', { of }, TIMEOUT_MS.trust)
}

/**
 * web.context: `OrivonWeb.openContext(origin, options?)` (capability-api.ts)
 * takes `origin` as its own argument -- unlike every other method on this
 * surface, which takes one options object -- so it needs this thin wrapper
 * around `webOpenContextBridge`, which still wants them merged into one
 * `{ origin, width?, height? }` for the CONTROL_CHANNEL payload
 * (surface/web.ts's own `exactOptionalPropertyTypes` flattening). Wiring
 * `webOpenContextBridge` straight through as `openContext` would silently
 * drop `origin` (a bare string has no `.origin` field), reaching the broker
 * as `{ origin: undefined }`.
 */
async function webOpenContext (origin: string, options?: { width?: number, height?: number }): Promise<MainWorldWebContextBridge> {
  const opts: { origin: string, width?: number, height?: number } = { origin }
  if (options?.width !== undefined) opts.width = options.width
  if (options?.height !== undefined) opts.height = options.height
  return await webOpenContextBridge(opts)
}

/** `orivon.web.setEmbedScript` (ADR-0039): a plain request/reply round trip, `idPublicKey`'s own shape. */
async function webSetEmbedScript (source: string): Promise<void> {
  await call('web.setEmbedScript', { source }, TIMEOUT_MS.webSetEmbedScript)
}

/**
 * What every method on `exposeFallback`'s surface does instead of
 * forwarding. `guarded` (main-world-attribution.ts) is the only
 * place a caller is attributed to the page, so an extension's script can be
 * refused (ADR-0045); `exposeFallback` crosses `contextBridge.
 * exposeInMainWorld` with no such attribution, so a page and a MAIN-world
 * extension script reaching a method here are indistinguishable. Refusing
 * every call keeps this surface fail-closed rather than granting extension
 * code the page's own access merely because `executeInMainWorld` was
 * unavailable or threw.
 */
function deniedRejection (): Promise<never> {
  return Promise.reject(toOrivonError('denied', { message: 'orivon: refused -- this surface has no caller-attribution filter' }))
}
/** `deniedRejection`'s synchronous twin, for `fs.readFileSync` alone -- matches its own never-a-Promise shape, exactly like `main-world-attribution.ts`'s `guarded(fn, true)`. */
function deniedThrow (): never {
  throw toOrivonError('denied', { message: 'orivon: refused -- this surface has no caller-attribution filter' })
}

/**
 * The surface exposed when `executeInMainWorld` is absent or throws
 * (`exposeOrivon`'s own doc below). Every method keeps its real shape -- an
 * app's `typeof window.orivon.fs.open === 'function'` feature check still
 * passes -- but refuses rather than forwards: this file cannot attribute a
 * caller to the page the way `installOrivon`'s `guarded` does, so forwarding
 * would hand a MAIN-world extension script the same access as the page.
 * Logged once, so a silently fail-closed `window.orivon` is still visible.
 */
function exposeFallback (): void {
  console.error('[orivon] window.orivon has no caller-attribution filter on this path (executeInMainWorld is absent or failed); every capability call will be refused')
  const app = { manifest: deniedRejection, grants: deniedRejection, requestGrant: deniedRejection, onOpenUrl: deniedThrow, requestSchemeHandler: deniedRejection, isSchemeHandler: deniedRejection, clientId: deniedRejection, setProgress: deniedRejection, openDevTools: deniedRejection, undeclaredResources: LIMITS.undeclaredResources }
  contextBridge.exposeInMainWorld('orivon', {
    version: 0,
    app,
    site: app,
    fs: {
      readFile: deniedRejection,
      writeFile: deniedRejection,
      readFileSync: deniedThrow,
      mkdir: deniedRejection,
      readdir: deniedRejection,
      stat: deniedRejection,
      rm: deniedRejection,
      rmdir: deniedRejection,
      utimes: deniedRejection,
      chmod: deniedRejection,
      rename: deniedRejection,
      open: deniedRejection,
      userSelected: deniedRejection
    },
    id: { publicKey: deniedRejection, sign: deniedRejection, requestIdentity: deniedRejection },
    secrets: { available: deniedRejection, encrypt: deniedRejection, decrypt: deniedRejection },
    trust: { websiteScore: deniedRejection, mark: deniedRejection },
    integrations: { installed: deniedRejection, install: deniedRejection },
    net: { lookup: deniedRejection, resolve: deniedRejection, localAddresses: deniedRejection },
    use: deniedRejection,
    pay: deniedRejection,
    fetch: deniedRejection,
    web: { openContext: deniedRejection, setEmbedScript: deniedRejection },
    bare: { versions: null, run: deniedRejection, paths: deniedRejection }
  })
}

/**
 * Exposes `window.orivon` in the calling preload's main world. Idempotent
 * per-world, but never called twice from the same script -- each caller
 * (app.ts, newtab.ts's fallback branch) calls it exactly once.
 *
 * FAIL-CLOSED, twice over: `contextBridge.executeInMainWorld` is
 * `@experimental` (electron.d.ts) -- confirmed working live (a throwaway
 * probe: a sandboxed preload, a function argument proxied and callable from
 * the main world, a callback passed back through it, a real main-world
 * ReadableStream built this way behaving normally for page code) -- but if
 * it is ever unavailable, OR THROWS (a serialisation refusal, a CSP issue,
 * an `@experimental` API not actually ready), this falls back to
 * `exposeFallback()`, whose every method refuses rather than forwards
 * (that file's own doc): `installOrivon`'s caller-attribution filter
 * (ADR-0045) only exists inside the `executeInMainWorld` path, so ship
 * nothing capability-bearing rather than grant a MAIN-world extension
 * script the same unfiltered access as the page, or, worse, abort the
 * whole preload script and leave the page with no `window.orivon` at all.
 */
/**
 * The proxied closures every CONTROL_CHANNEL method becomes -- what
 * `exposeOrivon` hands `installOrivon` for an ordinary tab's own main world,
 * and what `../child-host.ts` hands it for ADR-0046's hidden host instead,
 * with a `target` other than `window` so nothing is ever exposed to a main
 * world that runs no page code (`installOrivon`'s own `target` parameter,
 * already built for exactly this: a test never mutates the one shared global
 * environment either).
 */
export function buildOrivonBridge (): MainWorldBridge {
  return {
    appManifest,
    appGrants,
    undeclaredResources: LIMITS.undeclaredResources,
    appRequestGrant,
    appOnOpenUrl,
    appRequestSchemeHandler,
    appIsSchemeHandler,
    appClientId,
    integrationsInstalled,
    integrationsInstall,
    appSetProgress,
    appOpenDevTools,
    fsReadFile,
    fsWriteFile,
    fsSync: fsSyncEnvelope,
    fsMkdir,
    fsReaddir,
    fsRmdir,
    fsUtimes,
    fsChmod,
    fsStat,
    fsRm,
    fsRename,
    fsOpen,
    fsUserSelected,
    fsUserSelectedDirectory,
    idPublicKey,
    idSign,
    secretsAvailable,
    secretsEncrypt,
    secretsDecrypt,
    trustWebsiteScore,
    trustMark,
    webOpenContext: webOpenContextBridge,
    webSetEmbedScript,
    netConnect: netConnectBridge,
    netConnectSecure: netConnectSecureBridge,
    netUdpBind: netUdpBindBridge,
    netListen: netListenBridge,
    netListenSecure: netListenSecureBridge,
    netLookup: netLookupBridge,
    netResolve: netResolveBridge,
    netLocalAddresses: netLocalAddressesBridge,
    bareVersions: readBareVersions(),
    bareRun: bareRunBridge,
    barePaths: barePathsBridge,
    useRequest: useRequestBridge,
    useCall: useCallBridge,
    useStream: useStreamBridge,
    payRequest: payRequestBridge,
    fetchOpen
  }
}

export function exposeOrivon (): void {
  if (typeof contextBridge.executeInMainWorld !== 'function') {
    exposeFallback()
    return
  }

  const bridge = buildOrivonBridge()
  const limits = {
    readWindowBytes: LIMITS.readWindowBytes,
    writeWindowBytes: LIMITS.writeWindowBytes,
    inboundDatagramWindow: LIMITS.inboundDatagramWindow,
    outboundDatagramWindow: LIMITS.outboundDatagramWindow
  }
  try {
    // One synchronous stretch before any page script (./main-world-install.ts). The bridge goes to the last one only.
    for (const func of SURFACE_BUILDERS) contextBridge.executeInMainWorld({ func, args: [limits] })
    contextBridge.executeInMainWorld({
      func: installOrivon,
      args: [bridge, limits]
    })
  } catch (error) {
    console.error('[orivon] executeInMainWorld failed; falling back without net', error)
    try { contextBridge.executeInMainWorld({ func: releaseSurfaceBuilders, args: [] }) } catch { /* the fallback below refuses every call either way */ }
    exposeFallback()
  }
}

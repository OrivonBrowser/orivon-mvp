// The one function handed to `contextBridge.executeInMainWorld`. SERIALISED (Function.prototype.toString) and
// re-evaluated fresh in the main world, so every helper it needs must be declared INSIDE its own body: no free
// variables, no imports, no module-level consts (README.md's Design notes). `bridge` is a plain object of proxied
// closures surface/orivon.ts built, one per CONTROL_CHANNEL method; `target` defaults to the real `window`
// (overridable, matching @orivon/shim/globals.ts) so a test never mutates the shared global.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { BindScope, CapabilityRequest, InstallRequest, IpFamily, PaymentRequest, SecureConnectOptions, SecureListenOptions } from '../../contracts/index.js'
import type { MakeCodeStream } from './main-world-code-stream.js'
import type { MakeFetch } from './main-world-fetch.js'
import type { MakeStreamBuilders, StreamBuilders } from './main-world-streams.js'
import type {
  CallSiteMethods, MainWorldBridge, MainWorldDirectory, MainWorldDirectoryBridge, MainWorldFile, MainWorldWebContextBridge, OrivonLimits
} from './main-world-bridges.js'

export function installOrivon (
  bridge: MainWorldBridge,
  limits: OrivonLimits,
  target: { orivon?: unknown } = typeof window === 'undefined' ? {} : window as unknown as { orivon?: unknown },
  /** False only where the object never enters a main world (the child host's preload): there is no page frame to attribute a call to, and no script but the preload's own can reach it. README.md's Design notes. */
  attributeCallers = true
): void {
  /** Builds a REAL `Error`, unlike ../orivon-error.ts's isolated-world twin -- see README.md's Design notes for why, and why this file cannot import that one either way. */
  function toOrivonError (
    code: OrivonErrorCode,
    options: { message?: string, platformCode?: string } = {}
  ): Error & { code: OrivonErrorCode, platformCode?: string } {
    const { message = `orivon: ${code}`, platformCode } = options
    const error = new Error(message) as Error & { code: OrivonErrorCode, platformCode?: string }
    error.name = 'OrivonError'
    error.code = code
    if (platformCode !== undefined) error.platformCode = platformCode
    return error
  }
  /** The real `Error` a bridge rejection stands for (README.md's Design notes) -- one that does not look like one of ours (no string `.message`/`.code`) is returned unchanged. */
  function revived (error: unknown): unknown {
    if (typeof error !== 'object' || error === null) return error
    const candidate = error as { name?: unknown, message?: unknown, code?: unknown, platformCode?: unknown, handleId?: unknown }
    if (typeof candidate.message !== 'string' || typeof candidate.code !== 'string') return error
    const real = new Error(candidate.message) as Error & { code: string, platformCode?: string, handleId?: string }
    real.name = typeof candidate.name === 'string' ? candidate.name : 'OrivonError'
    real.code = candidate.code
    if (typeof candidate.platformCode === 'string') real.platformCode = candidate.platformCode
    if (typeof candidate.handleId === 'string') real.handleId = candidate.handleId
    return real
  }
  /** Rethrows a bridge rejection as `revived` makes it. */
  async function callRevived<T> (promise: Promise<T>): Promise<T> {
    try {
      return await promise
    } catch (error) {
      throw revived(error)
    }
  }
  /** A page-facing `closed`: revived, and marked handled so an abrupt close the page never listens for raises no `unhandledrejection` -- a page that does listen still sees the rejection. */
  function pageClosed (closed: Promise<void>): Promise<void> {
    const revived = callRevived(closed)
    revived.catch(() => {})
    return revived
  }
  const slotKey = Symbol.for('orivon.stream-builders')
  /** The stream builders, taken from the slot `./main-world-streams.ts`'s `installStreamBuilders` left on `target` in the same synchronous preload turn, and removed at once. Absent, every net method that builds a stream refuses: README.md's Design notes. */
  const makeStreamBuilders = Reflect.getOwnPropertyDescriptor(target, slotKey)?.value as MakeStreamBuilders | undefined
  Reflect.deleteProperty(target, slotKey)
  let streams: StreamBuilders | undefined
  try { if (typeof makeStreamBuilders === 'function') streams = makeStreamBuilders({ toOrivonError, callRevived, pageClosed }, limits) } catch { /* no stream builders; the net methods that need them refuse */ }
  const codeStreamKey = Symbol.for('orivon.code-stream')
  /** The builder of a `CodeStream`, taken from the slot `./main-world-code-stream.ts`'s `installCodeStreamBuilder` left, as the stream builders are. Absent, a function that streams refuses. */
  const makeCodeStream = Reflect.getOwnPropertyDescriptor(target, codeStreamKey)?.value as MakeCodeStream | undefined
  Reflect.deleteProperty(target, codeStreamKey)
  function streamsOrDenied (): StreamBuilders {
    if (streams === undefined) throw toOrivonError('denied', { message: 'orivon: the stream builders are unavailable in this page' })
    return streams
  }
  const fetchKey = Symbol.for('orivon.fetch')
  /** The builder of `orivon.fetch`, taken from the slot `./main-world-fetch.ts`'s `installFetchBuilder` left, as the stream builders are. Absent (the child host, a failed install), `orivon.fetch` rejects `unavailable`, as a Worker's does. */
  const makeFetch = Reflect.getOwnPropertyDescriptor(target, fetchKey)?.value as MakeFetch | undefined
  Reflect.deleteProperty(target, fetchKey)
  let pageFetch: (input: unknown, init?: unknown) => Promise<unknown> = async () => { throw toOrivonError('unavailable', { message: 'orivon: fetch is unavailable here' }) }
  try { if (typeof makeFetch === 'function' && streams !== undefined) pageFetch = makeFetch({ toOrivonError, callRevived, open: bridge.fetchOpen, creditedReadable: streams.creditedReadable }, limits) } catch { /* no fetch builder; orivon.fetch refuses */ }

  /** `fsOpen`'s counterpart to `buildSocket`/`buildUdpSocket` -- request/reply round trips, no port; each nested closure needs its own `callRevived` since any one can reject independently. */
  function buildFile (f: Awaited<ReturnType<typeof bridge.fsOpen>>): MainWorldFile {
    const read = async (opts: { position: number, length: number }): Promise<Uint8Array> => await callRevived(f.read(opts))
    const write = async (opts: { position: number, data: Uint8Array }): Promise<number> => await callRevived(f.write(opts))
    // The streams are positional reads (1 MiB each) and writes (a chunk each) in a row, so they cost and are refused as those are. Neither closes the file.
    const readable = ({ start = 0, end = Infinity }: { start?: number, end?: number } = {}): ReadableStream<Uint8Array> => {
      let position = start
      return new ReadableStream<Uint8Array>({
        pull: async (controller) => {
          const length = Math.min(1024 * 1024, end - position)
          const bytes = length > 0 ? await read({ position, length }) : new Uint8Array(0)
          if (bytes.length === 0) controller.close()
          else { position += bytes.length; controller.enqueue(bytes) }
        }
      }, { highWaterMark: 0 })
    }
    const writable = ({ start = 0 }: { start?: number } = {}): WritableStream<Uint8Array> => {
      let position = start
      return new WritableStream<Uint8Array>({
        write: async (chunk) => {
          if (!(chunk instanceof Uint8Array)) throw toOrivonError('invalid', { message: 'orivon: a file stream writes Uint8Array chunks' })
          for (let done = 0, count = 0; done < chunk.length; done += count, position += count) {
            count = await write({ position, data: done === 0 ? chunk : chunk.subarray(done) })
            if (!(count > 0)) throw toOrivonError('internal', { message: 'orivon: a file write wrote nothing' })
          }
        }
      })
    }
    return Object.freeze({
      id: f.id, name: f.name, read, write, readable, writable,
      stat: async () => await callRevived(f.stat()),
      truncate: async (length: number) => { await callRevived(f.truncate(length)) },
      sync: async () => { await callRevived(f.sync()) },
      close: async () => { await callRevived(f.close()) }
    })
  }

  /** `buildFile`'s own web.openContext counterpart (ADR-0019) -- `closed` is already live by the time it crosses here (surface/web.ts's watchClose), so `pageClosed` is all it needs, same as `s.closed` in `buildSocket`. */
  function buildWebContext (w: Awaited<ReturnType<typeof bridge.webOpenContext>>): MainWorldWebContextBridge {
    return Object.freeze({
      id: w.id, origin: w.origin, closed: pageClosed(w.closed),
      evaluate: async (script: string, options?: { timeoutMs?: number }) => await callRevived(w.evaluate(script, options)),
      close: async () => { await callRevived(w.close()) }
    })
  }

  /** `buildFile`'s own DirectoryHandle counterpart (A195) -- `open` reuses `buildFile` on whatever it resolves, so a folder-opened file gets the identical wrapped shape `orivon.fs.open()` itself would hand it. */
  function buildDirectory (d: MainWorldDirectoryBridge): MainWorldDirectory {
    return Object.freeze({
      id: d.id,
      readdir: async (path?: string, opts?: { kinds?: boolean }) => await callRevived(d.readdir(path, opts?.kinds === true)),
      rmdir: async (path: string) => { await callRevived(d.rmdir(path)) },
      stat: async (path?: string) => await callRevived(d.stat(path)),
      mkdir: async (path: string, opts?: { recursive?: boolean }) => { await callRevived(d.mkdir(path, opts)) },
      rm: async (path: string, opts?: { recursive?: boolean }) => { await callRevived(d.rm(path, opts)) },
      rename: async (from: string, to: string) => { await callRevived(d.rename(from, to)) },
      readFile: async (path: string) => await callRevived(d.readFile(path)),
      writeFile: async (path: string, data: Uint8Array) => { await callRevived(d.writeFile(path, data)) },
      open: async (path: string, flags: string) => buildFile(await callRevived(d.open(path, flags))),
      close: async () => { await callRevived(d.close()) }
    })
  }
  // Refuses extension code at every page-callable method below, over every built-in the decision path calls -- decision rule, what it catches and why: README.md's Design notes.
  const RealError = Error
  const nativeCaptureStackTrace = RealError.captureStackTrace
  const { defineProperty: defineOwn, getOwnPropertyDescriptor: ownDescriptor, apply: applyOwn, getPrototypeOf: getProtoOf, setPrototypeOf: setProtoOf, ownKeys: ownKeysOf } = Reflect
  const someOwn = Array.prototype.some
  const { indexOf: indexOfOwn, startsWith: startsWithOwn } = String.prototype
  function hasSource (text: unknown, needles: readonly string[]): boolean {
    return typeof text === 'string' && applyOwn(someOwn, needles, [(needle: string) => applyOwn(indexOfOwn, text, [needle]) !== -1])
  }
  /** A descriptor is read through its prototype chain for any field it lacks, so every one built or replayed here has none. */ function bare (d: PropertyDescriptor | undefined): PropertyDescriptor | undefined { if (d !== undefined) setProtoOf(d, null); return d }
  interface CallerFrame { fileName?: string, scriptNameOrSourceURL?: string, evalOrigin?: string }
  // A document that is itself a local file runs scripts it loaded from `file:`, as a web page does from http(s); a web document has no `file:` frame of its own to count.
  const fileDocument = typeof window !== 'undefined' && window.location.protocol === 'file:'
  /** Pure over already-captured frames (the wrapper's own already excluded). A verbatim top-level copy lives in tests/main-world-socket-extension-filter.test.ts -- one test there asserts the two never drift; this one cannot be imported (file header). */
  function callerIsRefused (frames: readonly CallerFrame[]): boolean {
    const isExtension = (f: CallerFrame): boolean =>
      hasSource(f.fileName, ['chrome-extension://']) || hasSource(f.scriptNameOrSourceURL, ['chrome-extension://']) || hasSource(f.evalOrigin, ['chrome-extension://'])
    // A real script's fileName only, STARTS-WITH -- never scriptNameOrSourceURL or an eval origin, both of which a `//# sourceURL=...` comment rewrites. README.md's Design notes.
    const startsWithAny = (text: unknown, prefixes: readonly string[]): boolean =>
      typeof text === 'string' && applyOwn(someOwn, prefixes, [(prefix: string) => applyOwn(startsWithOwn, text, [prefix])])
    const isPage = (f: CallerFrame): boolean => startsWithAny(f.fileName, ['http://', 'https://', 'blob:http://', 'blob:https://']) || (fileDocument && startsWithAny(f.fileName, ['file://']))
    if (applyOwn(someOwn, frames, [isExtension])) return true
    return !applyOwn(someOwn, frames, [isPage])
  }
  // The four CallSite.prototype methods, saved by mapFrames' own first call (forced synchronously below); a live/saved mismatch is itself tamper. mapFrames reads no built-in a page can redefine after install (Array species, index setters, Object.prototype fields). README.md's Design notes.
  let savedCallSiteMethods: CallSiteMethods | undefined
  function mapFrames (raw: readonly NodeJS.CallSite[]): CallerFrame[] {
    const frames: CallerFrame[] = []
    for (let i = 0; i < raw.length; i++) {
      const cs = raw[i] as NodeJS.CallSite
      const live = getProtoOf(cs) as CallSiteMethods
      if (savedCallSiteMethods === undefined) {
        savedCallSiteMethods = { getFileName: live.getFileName, getScriptNameOrSourceURL: live.getScriptNameOrSourceURL, isEval: live.isEval, getEvalOrigin: live.getEvalOrigin }
      } else if (live.getFileName !== savedCallSiteMethods.getFileName || live.getScriptNameOrSourceURL !== savedCallSiteMethods.getScriptNameOrSourceURL ||
                 live.isEval !== savedCallSiteMethods.isEval || live.getEvalOrigin !== savedCallSiteMethods.getEvalOrigin) {
        throw new RealError('orivon: CallSite prototype tampered')
      }
      const m = savedCallSiteMethods
      if (m.getFileName === undefined || m.getScriptNameOrSourceURL === undefined || m.isEval === undefined || m.getEvalOrigin === undefined) throw new RealError('orivon: CallSite methods unavailable')
      const value = {
        fileName: applyOwn(m.getFileName, cs, []) ?? undefined, scriptNameOrSourceURL: applyOwn(m.getScriptNameOrSourceURL, cs, []) ?? undefined, evalOrigin: applyOwn(m.isEval, cs, []) ? applyOwn(m.getEvalOrigin, cs, []) : undefined
      }
      if (!defineOwn(frames, i, { __proto__: null, value, writable: true, enumerable: true, configurable: true } as PropertyDescriptor)) throw new RealError('orivon: frame list unwritable')
    }
    return frames
  }
  /** Captures `exclude`'s caller's stack, excluding `exclude`'s own frame. `tampered: true` when the capture machinery was frozen first -- refuse rather than decide from an empty/partial stack. */
  function captureCaller (exclude: (...args: never[]) => unknown): { tampered: boolean, frames: CallerFrame[] } {
    const savedPrepare = bare(ownDescriptor(RealError, 'prepareStackTrace'))
    let setPrepare = false
    try { setPrepare = defineOwn(RealError, 'prepareStackTrace', { __proto__: null, value: (_e: Error, s: unknown) => s, writable: true, configurable: true, enumerable: false } as PropertyDescriptor) } catch { setPrepare = false }
    if (!setPrepare) return { tampered: true, frames: [] }
    const savedLimit = bare(ownDescriptor(RealError, 'stackTraceLimit'))
    let setLimit = false
    try { setLimit = defineOwn(RealError, 'stackTraceLimit', { __proto__: null, value: Infinity, writable: true, configurable: true, enumerable: false } as PropertyDescriptor) } catch { setLimit = false }
    // Any frozen value refuses raising it to Infinity, not just 0 -- README.md's Design notes.
    let tampered = !setLimit
    let frames: CallerFrame[] = []
    if (!tampered) {
      try {
        const holder = { __proto__: null } as { stack?: unknown }
        if (typeof nativeCaptureStackTrace === 'function') applyOwn(nativeCaptureStackTrace, RealError, [holder, exclude])
        else holder.stack = new RealError().stack
        frames = mapFrames(holder.stack as NodeJS.CallSite[])
        if (frames.length === 0) tampered = true
      } catch { tampered = true }
    }
    try { if (savedPrepare !== undefined) defineOwn(RealError, 'prepareStackTrace', savedPrepare); else delete (RealError as { prepareStackTrace?: unknown }).prepareStackTrace } catch { /* best effort restore */ }
    try { if (setLimit) { if (savedLimit !== undefined) defineOwn(RealError, 'stackTraceLimit', savedLimit); else delete (RealError as { stackTraceLimit?: unknown }).stackTraceLimit } } catch { /* best effort restore */ }
    return { tampered, frames }
  }
  // Forces the bootstrap capture NOW, before any page script runs; a failed one leaves savedCallSiteMethods `{}`, refusing every call. Genuinely CALLED: captureStackTrace's exclude only trims a frame on the stack.
  function bootstrapCallSiteMethods (): void { captureCaller(bootstrapCallSiteMethods) }
  bootstrapCallSiteMethods()
  if (savedCallSiteMethods === undefined) savedCallSiteMethods = {}
  function refusal (): Error & { code: OrivonErrorCode } { return toOrivonError('denied', { message: "orivon: refused -- the caller could not be attributed to this page's own script" }) }
  /** Wraps one page-callable leaf: `sync` (`fs.readFileSync` alone) throws on refusal, matching its own never-a-Promise shape; every other method rejects. Internal callers reach `fn` directly (`netConnectImpl` below), never through `wrapped`. */
  function guarded<F extends (...args: never[]) => unknown> (fn: F, sync = false): F {
    if (!attributeCallers) return fn
    function wrapped (...args: unknown[]): unknown {
      const captured = captureCaller(wrapped)
      if (captured.tampered || callerIsRefused(captured.frames)) {
        if (sync) throw refusal()
        return Promise.reject(refusal())
      }
      return applyOwn(fn, undefined, args)
    }
    return wrapped as unknown as F
  }
  // UNWRAPPED net.connect/net.connectSecure for ../routed/dial.ts (internal-net slot below). ADR-0071: an AbortSignal cannot cross the bridge, so the isolated side gets a function registering its cancel instead.
  async function dial (open: (rest: never, onAbandon?: (listener: () => void) => void) => Promise<Awaited<ReturnType<typeof bridge.netConnect>>>, opts: unknown): Promise<unknown> {
    const { signal, ...rest } = (typeof opts === 'object' && opts !== null ? opts : {}) as { signal?: unknown }
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw toOrivonError('invalid', { message: 'orivon: signal must be an AbortSignal' })
    if (signal?.aborted === true) throw toOrivonError('closed', { message: 'orivon: the connection attempt was aborted before it began' })
    let hook = (): void => {}
    const onAbandon = signal === undefined ? undefined : (listener: () => void): void => { hook = () => { listener() }; signal.addEventListener('abort', hook, { once: true }) }
    try { return streamsOrDenied().buildSocket(await callRevived(open(rest as never, onAbandon))) } finally { signal?.removeEventListener('abort', hook) }
  }
  const netConnectImpl = async (opts: { host: string, port: number, signal?: AbortSignal }): Promise<unknown> => await dial(bridge.netConnect, opts)
  const netConnectSecureImpl = async (opts: SecureConnectOptions): Promise<unknown> => await dial(bridge.netConnectSecure, opts)
  /** One blocking round trip over `bridge.fsSync`. It never throws, so the failure is built and thrown HERE, never via callRevived. */
  function syncCall (op: string, args: unknown[]): unknown {
    const r = bridge.fsSync(op, args)
    if (r.ok) return r.result
    throw toOrivonError(r.code, r.platformCode === undefined ? { message: r.message } : { message: r.message, platformCode: r.platformCode })
  }
  // The page's synchronous twin of `fs` (`Symbol.for('orivon.synchronous')`, like a Worker's): the path-based members only, no `open`, attributed like readFileSync.
  const synchronousFs = Object.fromEntries(['stat', 'readFile', 'writeFile', 'mkdir', 'readdir', 'rmdir', 'utimes', 'chmod', 'rm', 'rename'].map((op) => [op, guarded((...args: unknown[]) => syncCall(op, args), true)]))

  // `orivon.use`'s handles (README.md's Design notes: why the answer is read back field by field, and what a handle holds). Names and shapes
  // from the main process are checked here again; the name rule mirrors src/standards/type-spec.ts (tests/main-world-socket-use.test.ts compares the two).
  const freezeOwn = Object.freeze
  const isArrayOwn = Array.isArray
  const charCodeAtOwn = String.prototype.charCodeAt
  const RESERVED_NAMES = ['then', 'catch', 'finally', 'constructor', 'prototype', 'toString', 'valueOf', 'toJSON', 'code', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__proto__']
  const MAX_ASKED = 64
  const MAX_HANDLE_FUNCTIONS = 128
  function isHandleName (name: unknown): name is string {
    if (typeof name !== 'string' || name.length < 1 || name.length > 64) return false
    for (let i = 0; i < name.length; i++) {
      const c = applyOwn(charCodeAtOwn, name, [i]) as number
      const lower = c >= 97 && c <= 122
      if (i === 0 ? !lower : !(lower || (c >= 65 && c <= 90) || (c >= 48 && c <= 57))) return false
    }
    return !applyOwn(someOwn, RESERVED_NAMES, [(reserved: string) => reserved === name])
  }
  /** An own data property of `value`, read without a getter or the prototype chain. */
  function field (value: unknown, key: PropertyKey): unknown {
    return typeof value === 'object' && value !== null ? bare(ownDescriptor(value, key))?.value : undefined
  }
  function setItem (list: unknown[], index: number, value: unknown): void { defineOwn(list, index, { __proto__: null, value, writable: true, enumerable: true, configurable: true } as PropertyDescriptor) }
  /** A copy of a page's list of strings, or a refusal: nothing but plain strings, at most `MAX_ASKED`, ever crosses the bridge. */
  function stringList (value: unknown, what: string): string[] {
    const length = isArrayOwn(value) ? field(value, 'length') as number : -1
    if (length < 0 || length > MAX_ASKED) throw toOrivonError('invalid', { message: `orivon.use: ${what} must be a list of at most ${MAX_ASKED} strings` })
    const copy: string[] = []
    for (let i = 0; i < length; i++) {
      const item = field(value, i)
      if (typeof item !== 'string') throw toOrivonError('invalid', { message: `orivon.use: ${what} must hold strings only` })
      setItem(copy, i, item)
    }
    return copy
  }
  /** Whether the own list `names` holds `name`, read as `field` reads, so nothing a page put on a prototype is consulted. */
  function listed (names: unknown, name: string): boolean {
    if (!isArrayOwn(names)) return false
    for (let i = 0, count = field(names, 'length') as number; i < count; i++) if (field(names, i) === name) return true
    return false
  }
  /** The `CodeStream` of a function that streams, handed back at once: the bridge's closures are wrapped in the main world, where an object with `Symbol.asyncIterator` survives. A call that cannot even start fails the stream, as a failure to open it does. */
  function startStream (code: string, name: string, args: unknown[]): object {
    if (makeCodeStream === undefined) throw toOrivonError('denied', { message: 'orivon: the stream builder is unavailable in this page' })
    let source: ReturnType<typeof bridge.useStream>
    try {
      source = bridge.useStream(code, name, args)
    } catch (error) {
      source = { next: async () => await Promise.reject(error), cancel: () => {} }
    }
    return makeCodeStream({ next: async () => await callRevived(source.next()), cancel: () => { source.cancel() } }, (error) => revived(error) as Error)
  }
  /** The frozen, null-prototype handle for `code` from one `use.request` entry, or null when the entry is not exactly what was asked or holds no usable function. */
  function buildCodeHandle (code: string, spec: unknown): object | null {
    const names = field(spec, 'functions')
    if (field(spec, 'code') !== code || !isArrayOwn(names)) return null
    const streaming = field(spec, 'streams')
    const handle = { __proto__: null } as Record<string, unknown>
    defineOwn(handle, 'code', { __proto__: null, value: code, enumerable: true } as PropertyDescriptor)
    let methods = 0
    const count = field(names, 'length') as number
    for (let i = 0; i < count && methods < MAX_HANDLE_FUNCTIONS; i++) {
      const name = field(names, i)
      if (!isHandleName(name) || ownDescriptor(handle, name) !== undefined) continue
      const member = listed(streaming, name)
        ? guarded((...args: unknown[]) => startStream(code, name, args), true)
        : guarded(async (...args: unknown[]) => await callRevived(bridge.useCall(code, name, args)))
      defineOwn(handle, name, { __proto__: null, enumerable: true, value: member } as PropertyDescriptor)
      methods++
    }
    return methods === 0 ? null : freezeOwn(handle)
  }
  /** `orivon.use(code | codes, { groups? })`: one `use.request`, then a handle (or null) per code in the order asked. */
  async function useCodes (codes: unknown, options: unknown): Promise<unknown> {
    const single = typeof codes === 'string'
    const asked = single ? [codes] : stringList(codes, 'codes')
    if (options !== undefined && (typeof options !== 'object' || options === null)) throw toOrivonError('invalid', { message: 'orivon.use: options must be an object' })
    const groupsDescriptor = options === undefined ? undefined : bare(ownDescriptor(options, 'groups'))
    if ((groupsDescriptor !== undefined && !('value' in groupsDescriptor)) || (groupsDescriptor === undefined && options !== undefined && 'groups' in (options as object))) throw toOrivonError('invalid', { message: 'orivon.use: groups must be a list of strings' })
    const groups = groupsDescriptor?.value
    const answer = await callRevived(bridge.useRequest(asked, groups === undefined ? undefined : stringList(groups, 'groups')))
    const handles: unknown[] = []
    for (let i = 0; i < asked.length; i++) setItem(handles, i, buildCodeHandle(asked[i] as string, field(answer, i)))
    return single ? handles[0] : freezeOwn(handles)
  }

  // `orivon.id.requestIdentity`: an alias of NOSTR_0_1 over the two round trips of `orivon.use`, so its grant is the one behind `window.nostr`; the handle is built in ./main-world-streams.ts (README.md's Design notes).
  const IDENTITY_CODE = 'NOSTR_0_1'
  /** One `use.request` for the key and the right to sign, asked as `orivon.use` asks. Only the kind 'nostr' exists; any other answers null before anything is asked. */
  async function requestIdentity (opts: unknown): Promise<object | null> {
    if (field(opts, 'kind') !== 'nostr') return null
    const spec = field(await callRevived(bridge.useRequest([IDENTITY_CODE], ['public-key', 'sign'])), 0)
    const names = field(spec, 'functions')
    if (field(spec, 'code') !== IDENTITY_CODE || !isArrayOwn(names)) return null
    const granted = { getPublicKey: false, signEvent: false }
    for (let i = 0, count = field(names, 'length') as number; i < count; i++) {
      const name = field(names, i)
      if (name === 'getPublicKey') granted.getPublicKey = true
      else if (name === 'signEvent') granted.signEvent = true
    }
    if (!granted.getPublicKey && !granted.signEvent) return null
    const helpers = { guarded, field, ownKeysOf, isArray: isArrayOwn, freeze: freezeOwn, charCodeAt: (text: string, index: number) => applyOwn(charCodeAtOwn, text, [index]) as number, callCode: async (fn: string, args: unknown[]) => await callRevived(bridge.useCall(IDENTITY_CODE, fn, args)) }
    return streamsOrDenied().buildIdentity(granted, helpers)
  }

  // `orivon.pay` (README.md's Design notes): the request is copied from own data properties only, each once, so no getter or toString runs and
  // only plain strings and the two lists cross (a Proxy's descriptor trap may run, and what it returns is what is copied); the receipt is read back field by field, as a code handle is. The count mirrors `PAY_LIMITS.accepts`.
  const MAX_PAY_ACCEPTS = 8
  const isSafeIntegerOwn = Number.isSafeInteger
  function setField (target: object, key: string, value: unknown): void { defineOwn(target, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true } as PropertyDescriptor) }
  function payText (value: unknown, what: string, optional = false): string | undefined {
    if (value === undefined && optional) return undefined
    if (typeof value !== 'string') throw toOrivonError('invalid', { message: `orivon.pay: ${what} must be a string` })
    return value
  }
  function payRequestCopy (request: unknown): PaymentRequest {
    const amount = field(request, 'amount')
    const accepts = field(request, 'accepts')
    const length = isArrayOwn(accepts) ? field(accepts, 'length') as number : -1
    if (typeof amount !== 'object' || amount === null || !(length >= 1 && length <= MAX_PAY_ACCEPTS)) throw toOrivonError('invalid', { message: `orivon.pay: a request needs an amount and 1 to ${MAX_PAY_ACCEPTS} ways to be paid` })
    const price = {}
    setField(price, 'value', payText(field(amount, 'value'), 'amount.value'))
    setField(price, 'unit', payText(field(amount, 'unit'), 'amount.unit'))
    const list: unknown[] = []
    for (let i = 0; i < length; i++) {
      const entry = field(accepts, i)
      const accept = {}
      for (const key of ['code', 'to']) setField(accept, key, payText(field(entry, key), `accepts[${i}].${key}`))
      for (const key of ['asset', 'chain', 'lightning']) {
        const optional = payText(field(entry, key), `accepts[${i}].${key}`, true)
        if (optional !== undefined) setField(accept, key, optional)
      }
      setItem(list, i, accept)
    }
    const copy = {}
    setField(copy, 'amount', price)
    setField(copy, 'accepts', list)
    for (const key of ['reference', 'deadline']) {
      const optional = payText(field(request, key), key, true)
      if (optional !== undefined) setField(copy, key, optional)
    }
    return copy as PaymentRequest
  }
  function payReceipt (value: unknown): object {
    const accepted = field(value, 'accepted')
    const txid = field(value, 'txid')
    const preimage = field(value, 'preimage')
    if (typeof accepted !== 'number' || !isSafeIntegerOwn(accepted) || (typeof txid !== 'string' && typeof preimage !== 'string')) throw toOrivonError('internal', { message: 'orivon.pay: the receipt could not be read' })
    const receipt = {}
    setField(receipt, 'accepted', accepted)
    if (typeof txid === 'string') setField(receipt, 'txid', txid)
    else setField(receipt, 'preimage', preimage)
    return freezeOwn(receipt)
  }
  /** The handle of a payment the browser accepted for asking. `done` settles with the receipt or the one rejection of its end; neither it nor `closed` can raise an unhandled rejection. */
  function buildPayment (p: Awaited<ReturnType<typeof bridge.payRequest>>): object {
    const done = (async () => payReceipt(await callRevived(p.done)))()
    done.catch(() => {})
    return freezeOwn({
      id: p.id,
      status: guarded(async () => await callRevived(p.status())),
      done,
      closed: pageClosed(p.closed),
      close: guarded(async () => { await callRevived(p.close()) })
    })
  }

  const app = Object.freeze({
    manifest: guarded(async () => await callRevived(bridge.appManifest())),
    grants: guarded(async () => await callRevived(bridge.appGrants())),
    requestGrant: guarded(async (request: CapabilityRequest) => await callRevived(bridge.appRequestGrant(request))),
    onOpenUrl: guarded((listener: (url: string) => void) => bridge.appOnOpenUrl(listener)), requestSchemeHandler: guarded(async (scheme: string) => await callRevived(bridge.appRequestSchemeHandler(scheme))), isSchemeHandler: guarded(async (scheme: string) => await callRevived(bridge.appIsSchemeHandler(scheme))),
    clientId: guarded(async () => await callRevived(bridge.appClientId()))
  })
  const api = {
    version: 0, app, site: app,
    fs: Object.freeze({
      readFile: guarded(async (path: string) => await callRevived(bridge.fsReadFile(path))),
      writeFile: guarded(async (path: string, data: Uint8Array) => { await callRevived(bridge.fsWriteFile(path, data)) }),
      // NOT `async`, genuinely synchronous through `executeInMainWorld` -- see `syncCall`.
      readFileSync: guarded((path: string) => syncCall('readFile', [path]) as Uint8Array, true),
      mkdir: guarded(async (path: string, opts?: { recursive?: boolean }) => { await callRevived(bridge.fsMkdir(path, opts)) }),
      readdir: guarded(async (path: string, opts?: { kinds?: boolean }) => await callRevived(bridge.fsReaddir(path, opts?.kinds === true))),
      rmdir: guarded(async (path: string) => { await callRevived(bridge.fsRmdir(path)) }),
      utimes: guarded(async (path: string, times: { atimeMs?: number, mtimeMs?: number }) => { await callRevived(bridge.fsUtimes(path, times?.atimeMs, times?.mtimeMs)) }), chmod: guarded(async (path: string, mode: number) => { await callRevived(bridge.fsChmod(path, mode)) }),
      stat: guarded(async (path: string) => await callRevived(bridge.fsStat(path))),
      rm: guarded(async (path: string, opts?: { recursive?: boolean }) => { await callRevived(bridge.fsRm(path, opts)) }),
      rename: guarded(async (from: string, to: string) => { await callRevived(bridge.fsRename(from, to)) }),
      open: guarded(async (path: string, flags: string) => buildFile(await callRevived(bridge.fsOpen(path, flags)))),
      // Routes on `opts?.directory`, matching capability-api.ts's own overload split (A195).
      userSelected: guarded(async (opts?: { directory?: boolean, multiple?: boolean }) => {
        if (opts?.directory === true) {
          const dir = await callRevived(bridge.fsUserSelectedDirectory())
          return dir === null ? null : buildDirectory(dir)
        }
        const fileOpts = opts?.multiple === undefined ? undefined : { multiple: opts.multiple }
        return (await callRevived(bridge.fsUserSelected(fileOpts))).map(buildFile)
      })
    }),
    id: Object.freeze({
      publicKey: guarded(async (opts: { curve: string }) => await callRevived(bridge.idPublicKey(opts.curve))),
      sign: guarded(async (opts: { curve: string, payload: Uint8Array }) => await callRevived(bridge.idSign(opts.curve, opts.payload))),
      requestIdentity: guarded(requestIdentity)
    }),
    secrets: Object.freeze({
      available: guarded(async () => await callRevived(bridge.secretsAvailable())),
      encrypt: guarded(async (plaintext: Uint8Array) => await callRevived(bridge.secretsEncrypt(plaintext))),
      decrypt: guarded(async (ciphertext: Uint8Array) => await callRevived(bridge.secretsDecrypt(ciphertext)))
    }),
    trust: Object.freeze({
      websiteScore: guarded(async (address: string) => await callRevived(bridge.trustWebsiteScore(address))),
      mark: guarded(async (of: string) => await callRevived(bridge.trustMark(of)))
    }),
    integrations: Object.freeze({ installed: guarded(async () => await callRevived(bridge.integrationsInstalled())), install: guarded(async (request: InstallRequest) => await callRevived(bridge.integrationsInstall(request))) }),
    use: guarded(useCodes),
    fetch: guarded(pageFetch),
    pay: guarded(async (request: unknown) => buildPayment(await callRevived(bridge.payRequest(payRequestCopy(request))))),
    web: Object.freeze({
      openContext: guarded(async (origin: string, options?: { width?: number, height?: number }) => buildWebContext(await callRevived(bridge.webOpenContext({ origin, ...options })))),
      setEmbedScript: guarded(async (source: string) => { await callRevived(bridge.webSetEmbedScript(source)) })
    }),
    net: Object.freeze({
      connect: guarded(netConnectImpl),
      connectSecure: guarded(netConnectSecureImpl),
      udpBind: guarded(async (opts: { port: number, scope?: BindScope, family?: IpFamily }) => { const { buildUdpSocket } = streamsOrDenied(); return buildUdpSocket(await callRevived(bridge.netUdpBind(opts))) }),
      listen: guarded(async (opts: { port: number, scope?: BindScope, family?: IpFamily }) => { const { buildServer } = streamsOrDenied(); return buildServer(await callRevived(bridge.netListen(opts))) }),
      listenSecure: guarded(async (opts: SecureListenOptions) => { const { buildServer } = streamsOrDenied(); return buildServer(await callRevived(bridge.netListenSecure(opts))) }),
      lookup: guarded(async (opts: { hostname: string }) => await callRevived(bridge.netLookup(opts))),
      localAddresses: guarded(async () => await callRevived(bridge.netLocalAddresses()))
    }),
    bare: Object.freeze({
      versions: bridge.bareVersions === null ? null : Object.freeze({ bare: bridge.bareVersions.bare }),
      run: guarded(async (entry: string, args?: readonly string[]) => { const { buildBareWorker } = streamsOrDenied(); return buildBareWorker(await callRevived(bridge.bareRun(entry, args))) }),
      paths: guarded(async () => await callRevived(bridge.barePaths()))
    })
  }
  // Not on the child host's object: it never meets a page, so there is no call to attribute.
  if (attributeCallers) Object.defineProperty(api, Symbol.for('orivon.synchronous'), { value: Object.freeze({ fs: Object.freeze(synchronousFs) }) })
  // Not assignable: a page script could otherwise replace orivon.net.connect for every other script on the page.
  Object.defineProperty(target, 'orivon', { value: Object.freeze(api), writable: false, configurable: false, enumerable: true })
  // A private slot for the ../routed/ installers alone -- README.md's Design notes. `callerIsPage` is `guarded`'s own attribution, shared rather than copied a third time.
  try {
    Reflect.defineProperty(target, Symbol.for('orivon.internal-net'), {
      value: Object.freeze({
        connect: netConnectImpl, connectSecure: netConnectSecureImpl,
        callerIsPage: (exclude: (...args: never[]) => unknown) => { const c = captureCaller(exclude); return !c.tampered && !callerIsRefused(c.frames) }
      }),
      writable: false, configurable: true, enumerable: false
    })
  } catch { /* no internal net path for ../routed/ this session; it fails closed on its own missing-slot check */ }
}

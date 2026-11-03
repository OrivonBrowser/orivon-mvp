// The one function handed to `contextBridge.executeInMainWorld`. SERIALISED (Function.prototype.toString) and
// re-evaluated fresh in the main world, so every helper it needs must be declared INSIDE its own body: no free
// variables, no imports, no module-level consts (README.md's Design notes). `bridge` is a plain object of proxied
// closures surface/orivon.ts built, one per CONTROL_CHANNEL method; `target` defaults to the real `window`
// (overridable, matching src/shim/globals.ts) so a test never mutates the shared global.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { BindScope, CapabilityRequest, SecureConnectOptions } from '../../contracts/index.js'
import type { MakeStreamBuilders, StreamBuilders } from './main-world-streams.js'
import type {
  CallSiteMethods, MainWorldBridge, MainWorldDirectoryBridge, MainWorldFile, MainWorldWebContextBridge, OrivonLimits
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
  /** Rebuilds a real `Error` from a bridge rejection (README.md's Design notes) -- one that does not look like one of ours (no string `.message`/`.code`) passes through unchanged. */
  async function callRevived<T> (promise: Promise<T>): Promise<T> {
    try {
      return await promise
    } catch (error) {
      if (typeof error !== 'object' || error === null) throw error
      const candidate = error as { name?: unknown, message?: unknown, code?: unknown, platformCode?: unknown, handleId?: unknown }
      if (typeof candidate.message !== 'string' || typeof candidate.code !== 'string') throw error
      const revived = new Error(candidate.message) as Error & { code: string, platformCode?: string, handleId?: string }
      revived.name = typeof candidate.name === 'string' ? candidate.name : 'OrivonError'
      revived.code = candidate.code
      if (typeof candidate.platformCode === 'string') revived.platformCode = candidate.platformCode
      if (typeof candidate.handleId === 'string') revived.handleId = candidate.handleId
      throw revived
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
  function streamsOrDenied (): StreamBuilders {
    if (streams === undefined) throw toOrivonError('denied', { message: 'orivon: the stream builders are unavailable in this page' })
    return streams
  }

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
  function buildDirectory (d: MainWorldDirectoryBridge): MainWorldDirectoryBridge {
    return Object.freeze({
      id: d.id,
      readdir: async (path?: string) => await callRevived(d.readdir(path)),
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

  // UNWRAPPED net.connect/net.connectSecure for ../routed/dial.ts (internal-net slot below). ADR-0071: an AbortSignal cannot
  // cross the bridge, so the isolated side gets a function registering its cancel instead.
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
  const synchronousFs: Record<string, unknown> = {}
  for (const op of ['stat', 'readFile', 'writeFile', 'mkdir', 'readdir', 'rm', 'rename']) synchronousFs[op] = guarded((...args: unknown[]) => syncCall(op, args), true)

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
  /** The frozen, null-prototype handle for `code` from one `use.request` entry, or null when the entry is not exactly what was asked or holds no usable function. */
  function buildCodeHandle (code: string, spec: unknown): object | null {
    const names = field(spec, 'functions')
    if (field(spec, 'code') !== code || !isArrayOwn(names)) return null
    const handle = { __proto__: null } as Record<string, unknown>
    defineOwn(handle, 'code', { __proto__: null, value: code, enumerable: true } as PropertyDescriptor)
    let methods = 0
    const count = field(names, 'length') as number
    for (let i = 0; i < count && methods < MAX_HANDLE_FUNCTIONS; i++) {
      const name = field(names, i)
      if (!isHandleName(name) || ownDescriptor(handle, name) !== undefined) continue
      defineOwn(handle, name, { __proto__: null, enumerable: true, value: guarded(async (...args: unknown[]) => await callRevived(bridge.useCall(code, name, args))) } as PropertyDescriptor)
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

  // `orivon.id.requestIdentity`: an alias of NOSTR_0_1 over the two round trips of `orivon.use`, so its grant is the one behind `window.nostr` (README.md's Design notes).
  const IDENTITY_CODE = 'NOSTR_0_1'
  let identities = 0
  /** The 32 bytes of the lower-case hexadecimal key `NOSTR_0_1.getPublicKey` answers, or a refusal: nothing else becomes a key. */
  function keyBytes (answer: unknown): Uint8Array {
    const hex = field(answer, 'hex')
    const bytes = new Uint8Array(32)
    if (typeof hex !== 'string' || hex.length !== 64) throw toOrivonError('unavailable', { message: 'orivon.id: the Account gave no Nostr key' })
    for (let i = 0; i < 64; i++) {
      const c = applyOwn(charCodeAtOwn, hex, [i]) as number
      const digit = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : -1
      if (digit < 0) throw toOrivonError('unavailable', { message: 'orivon.id: the Account gave no Nostr key' })
      bytes[i >> 1] = i % 2 === 0 ? digit * 16 : (bytes[i >> 1] as number) + digit
    }
    return bytes
  }
  /** NIP-01's four fields in the module's spelling, from own data properties only; any other field is refused, so a page cannot name the key it signs as. */
  function identityEvent (event: unknown): object {
    if (typeof event !== 'object' || event === null || isArrayOwn(event)) throw toOrivonError('invalid', { message: 'orivon.id: an event must be an object' })
    const keys = ownKeysOf(event)
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      if (key !== 'created_at' && key !== 'kind' && key !== 'tags' && key !== 'content') throw toOrivonError('invalid', { message: 'orivon.id: an event has only created_at, kind, tags and content' })
    }
    return { createdAt: field(event, 'created_at'), kind: field(event, 'kind'), tags: field(event, 'tags'), content: field(event, 'content') }
  }
  /** The handle of one granted `NOSTR_0_1` answer: README.md's Design notes say what its calls and `closed` mean when the grant goes. */
  function buildIdentity (granted: { getPublicKey: boolean, signEvent: boolean }): object {
    let ended: 'closed' | 'revoked' | undefined
    let resolveClosed = (): void => {}
    let rejectClosed = (_error: unknown): void => {}
    const closed = new Promise<void>((resolve, reject) => { resolveClosed = resolve; rejectClosed = reject })
    closed.catch(() => {})
    const revokedError = (): Error => toOrivonError('revoked', { message: 'orivon.id: the grant behind this identity was withdrawn' })
    function end (how: 'closed' | 'revoked'): void {
      if (ended !== undefined) return
      ended = how
      if (how === 'closed') resolveClosed()
      else rejectClosed(revokedError())
    }
    /** A denial is the person's Reject or a grant taken away; getPublicKey asks nothing, so only the second can deny it, and asking for it again tells the two apart for a signature. */
    async function grantGone (fn: string): Promise<boolean> {
      if (fn === 'getPublicKey') return true
      if (!granted.getPublicKey) return false
      try { await callRevived(bridge.useCall(IDENTITY_CODE, 'getPublicKey', [])); return false } catch (error) { return field(error, 'code') === 'denied' }
    }
    async function run (fn: 'getPublicKey' | 'signEvent', args: unknown[]): Promise<unknown> {
      if (ended !== undefined) throw ended === 'closed' ? toOrivonError('closed', { message: 'orivon.id: this identity is closed' }) : revokedError()
      if (!granted[fn]) throw toOrivonError('denied')
      try {
        return await callRevived(bridge.useCall(IDENTITY_CODE, fn, args))
      } catch (error) {
        if (field(error, 'code') !== 'denied' || !(await grantGone(fn))) throw error
        end('revoked')
        throw revokedError()
      }
    }
    const handle = { __proto__: null } as Record<string, unknown>
    const set = (name: string, value: unknown): void => { defineOwn(handle, name, { __proto__: null, value, enumerable: true } as PropertyDescriptor) }
    set('id', `identity-${++identities}`)
    set('kind', 'nostr')
    set('closed', closed)
    set('close', guarded(async () => { end('closed') }))
    set('publicKey', guarded(async () => keyBytes(await run('getPublicKey', []))))
    set('signEvent', guarded(async (event: unknown) => {
      const signed = await run('signEvent', [identityEvent(event)])
      return { id: field(signed, 'id'), pubkey: field(signed, 'pubkey'), created_at: field(signed, 'createdAt'), kind: field(signed, 'kind'), tags: field(signed, 'tags'), content: field(signed, 'content'), sig: field(signed, 'sig') }
    }))
    return freezeOwn(handle)
  }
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
    return granted.getPublicKey || granted.signEvent ? buildIdentity(granted) : null
  }

  const app = Object.freeze({
    manifest: guarded(async () => await callRevived(bridge.appManifest())),
    grants: guarded(async () => await callRevived(bridge.appGrants())),
    requestGrant: guarded(async (request: CapabilityRequest) => await callRevived(bridge.appRequestGrant(request))),
    onOpenUrl: guarded((listener: (url: string) => void) => bridge.appOnOpenUrl(listener)), requestSchemeHandler: guarded(async (scheme: string) => await callRevived(bridge.appRequestSchemeHandler(scheme))), isSchemeHandler: guarded(async (scheme: string) => await callRevived(bridge.appIsSchemeHandler(scheme)))
  })
  const api = {
    version: 0, app, site: app,
    fs: Object.freeze({
      readFile: guarded(async (path: string) => await callRevived(bridge.fsReadFile(path))),
      writeFile: guarded(async (path: string, data: Uint8Array) => { await callRevived(bridge.fsWriteFile(path, data)) }),
      // NOT `async`, genuinely synchronous through `executeInMainWorld` -- see `syncCall`.
      readFileSync: guarded((path: string) => syncCall('readFile', [path]) as Uint8Array, true),
      mkdir: guarded(async (path: string, opts?: { recursive?: boolean }) => { await callRevived(bridge.fsMkdir(path, opts)) }),
      readdir: guarded(async (path: string) => await callRevived(bridge.fsReaddir(path))),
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
    trust: Object.freeze({ websiteScore: guarded(async (address: string) => await callRevived(bridge.trustWebsiteScore(address))) }),
    use: guarded(useCodes),
    web: Object.freeze({
      openContext: guarded(async (origin: string, options?: { width?: number, height?: number }) => buildWebContext(await callRevived(bridge.webOpenContext({ origin, ...options })))),
      setEmbedScript: guarded(async (source: string) => { await callRevived(bridge.webSetEmbedScript(source)) })
    }),
    net: Object.freeze({
      connect: guarded(netConnectImpl),
      connectSecure: guarded(netConnectSecureImpl),
      udpBind: guarded(async (opts: { port: number, scope?: BindScope }) => { const { buildUdpSocket } = streamsOrDenied(); return buildUdpSocket(await callRevived(bridge.netUdpBind(opts))) }),
      listen: guarded(async (opts: { port: number, scope?: BindScope }) => { const { buildServer } = streamsOrDenied(); return buildServer(await callRevived(bridge.netListen(opts))) }),
      lookup: guarded(async (opts: { hostname: string }) => await callRevived(bridge.netLookup(opts)))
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

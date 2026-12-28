// Attributes a call to the page's own script (ADR-0045): the built-ins it decides with are saved here, before any page
// script runs. SERIALISED into the main world; why each step is what it is: README.md's Design notes.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { CallSiteMethods, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceAttribution (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window,
  /** False only where the object never enters a main world (the child host's preload): there is no page frame to attribute a call to, and no script but the preload's own can reach it. README.md's Design notes. */
  attributeCallers = true
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { toOrivonError } = builders

  // Refuses extension code at every page-callable method below, over every built-in the decision path calls -- decision rule, what it catches and why: README.md's Design notes.
  const RealError = Error
  const nativeCaptureStackTrace = RealError.captureStackTrace
  const { defineProperty: defineOwn, getOwnPropertyDescriptor: ownDescriptor, apply: applyOwn, getPrototypeOf: getProtoOf, setPrototypeOf: setProtoOf } = Reflect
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

  builders.captureCaller = captureCaller
  builders.callerIsRefused = callerIsRefused
  builders.guarded = guarded
}

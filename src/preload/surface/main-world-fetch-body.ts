// How the body of an `orivon.fetch` read is held: the isolated world's callbacks reach the page's stream weakly once its
// window is full, so a body the page dropped unread is collected and its read given up (./DESIGN.md). SERIALISED into the
// main world: it takes what it needs from the shared slot (./main-world-errors.ts makes it).

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { CreditedReadPort, FetchCell, FetchLink, FetchSink, MainWorldFetchBridge, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceFetchBody (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const applyOwn = Reflect.apply
  // What lets a body the page dropped unread be collected and its read given up (`linkBody`). Without them a body keeps its place until it ends.
  const weak = typeof WeakRef === 'function' && typeof FinalizationRegistry === 'function'
    ? {
        Ref: WeakRef,
        deref: WeakRef.prototype.deref as () => object | undefined,
        register: FinalizationRegistry.prototype.register,
        unregister: FinalizationRegistry.prototype.unregister,
        unread: new FinalizationRegistry<() => void>((giveUp) => { giveUp() })
      }
    : undefined

  function sinkOf (cell: FetchCell): FetchSink | undefined {
    return cell.strong ?? (cell.ref === undefined || weak === undefined ? undefined : applyOwn(weak.deref, cell.ref, []) as FetchSink | undefined)
  }
  /** The two callbacks the isolated world keeps. Made apart from `linkBody` so that what they close over is `cell` alone. */
  function forwardersOf (cell: FetchCell): { data: (chunk: Uint8Array) => void, end: (code: OrivonErrorCode | undefined, platformCode?: string) => void } {
    return {
      data: (chunk) => { sinkOf(cell)?.data?.(chunk) },
      end: (code, platformCode) => { sinkOf(cell)?.end?.(code, platformCode) }
    }
  }
  /** The abort listener of a body. It reaches the stream through `cell`, so a signal that outlives the body does not keep it. */
  function abortOf (cell: FetchCell, cancel: () => void, closed: () => Error): () => void {
    return () => { cancel(); sinkOf(cell)?.fail?.(closed()) }
  }
  /**
   * The read half of a body as `creditedReadable` takes it. The isolated world keeps the callbacks it is handed while the port is open, so they reach the
   * stream through `cell`: strongly while the window has room, through a `WeakRef` alone once it is full. A stream the page drops then is collected and
   * the registry runs `giveUp`. DESIGN.md says why.
   */
  function linkBody (opened: MainWorldFetchBridge, windowBytes: number, giveUp: () => void): FetchLink {
    const sink = { __proto__: null } as FetchSink
    const cell = { __proto__: null, ref: weak === undefined ? undefined : new weak.Ref(sink), strong: sink } as FetchCell
    const forward = forwardersOf(cell)
    // The bytes sent and not yet credited back, as the browser counts them: at the window it sends no more.
    let held = 0
    let over = false
    const port = {
      __proto__: null,
      onData: (listener: (chunk: Uint8Array) => void) => {
        sink.data = (chunk) => {
          held += chunk.byteLength
          if (weak !== undefined && held >= windowBytes) cell.strong = undefined
          listener(chunk)
        }
        opened.onData(forward.data)
      },
      onReadEnd: (listener: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => { sink.end = listener; opened.onReadEnd(forward.end) },
      reportConsumed: (bytes: number) => {
        held -= bytes
        if (!over && held < windowBytes) cell.strong = sink
        opened.reportConsumed(bytes)
      }
    } as CreditedReadPort
    if (weak !== undefined) applyOwn(weak.register, weak.unread, [sink, giveUp, sink])
    return {
      port,
      sink,
      cell,
      release: () => {
        over = true
        if (weak === undefined) return
        cell.strong = undefined
        applyOwn(weak.unregister, weak.unread, [sink])
      }
    }
  }

  builders.linkBody = linkBody
  builders.abortOf = abortOf
}

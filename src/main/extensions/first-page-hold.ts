// A content blocker reads its filter lists after its extension has loaded, and a request made before then passes it
// unfiltered. While a bundled blocker is not ready, the requests a web page makes for its parts wait here; the page's
// own document never does, and neither do Orivon's pages or an extension's own requests. The bundled list says which
// event's listener the extension registers once it filters. Durable: no Electron.

/** The longest the parts of a page wait, counted from the first one that does: a blocker that never starts must not
 * stop browsing. On a busy machine a blocker was ready 2 to 5 s after a page first asked. */
export const FIRST_PAGE_HOLD_LIMIT_MS = 8_000

export interface FirstPageHold {
  /** The extension loaded from `path` is to be waited for, until it registers a listener for `readyEvent`. */
  readonly expect: (path: string, readyEvent: string) => void
  readonly loaded: (path: string, extensionId: string) => void
  /** An extension registered a `webRequest` listener. */
  readonly listening: (extensionId: string, event: unknown) => void
  /** Every extension that was going to load has: one still not loaded never will. */
  readonly loadingEnded: () => void
  /** Settles when a part of a page may go on; undefined when it may at once. */
  readonly wait: () => Promise<void> | undefined
}

export function createFirstPageHold (options: { readonly limitMs: number, readonly warn: (message: string) => void }): FirstPageHold {
  const awaited = new Map<string, { readonly readyEvent: string, id?: string }>()
  let held: Promise<void> | undefined
  let release: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const settleIfDone = (): void => {
    if (awaited.size > 0) return
    if (timer !== undefined) clearTimeout(timer)
    release?.()
    held = release = timer = undefined
  }
  const drop = (matches: (path: string, entry: { readonly readyEvent: string, id?: string }) => boolean): void => {
    for (const [path, entry] of awaited) if (matches(path, entry)) awaited.delete(path)
    settleIfDone()
  }

  return {
    expect (path, readyEvent) { awaited.set(path, { readyEvent }) },
    loaded (path, extensionId) {
      const entry = awaited.get(path)
      if (entry !== undefined) entry.id = extensionId
    },
    listening (extensionId, event) { drop((_path, entry) => entry.id === extensionId && entry.readyEvent === event) },
    loadingEnded () { drop((_path, entry) => entry.id === undefined) },
    wait () {
      if (awaited.size === 0) return undefined
      held ??= new Promise<void>((resolve) => {
        release = resolve
        timer = setTimeout(() => {
          options.warn(`[startup] the content blocker was not ready ${String(options.limitMs)} ms after a page asked for its parts: they went on unfiltered`)
          awaited.clear()
          settleIfDone()
        }, options.limitMs)
        timer.unref?.()
      })
      return held
    }
  }
}

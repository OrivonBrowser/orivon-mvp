// The windows of one session's record, and which one the person is using. A destroyed window throws on every read,
// its id included, so ids are kept from the first sight of a window and each read is behind `isDestroyed`.
import type { BaseWindow } from 'electron'
import type { Notices } from './record-notices.js'
import type { HostCallbacks } from './types.js'

interface Known {
  readonly id: number
  /** Asked once, when the window is first recorded. */
  readonly popup: boolean
}

export interface WindowList {
  readonly all: () => BaseWindow[]
  readonly has: (window: BaseWindow) => boolean
  readonly byId: (id: number) => BaseWindow | undefined
  /** The id of a window that has been recorded, destroyed or not. */
  readonly idOf: (window: BaseWindow) => number
  /** Whether the window is closing, or gone. */
  readonly isClosing: (window: BaseWindow) => boolean
  readonly record: (window: BaseWindow) => void
  /** Leaves it out of the record; it is still watched, and may be recorded again. */
  readonly forget: (window: BaseWindow) => void
  readonly focus: (window: BaseWindow) => void
  readonly current: () => BaseWindow | undefined
  readonly lastOrdinary: () => BaseWindow | undefined
}

export function createWindowList (host: HostCallbacks, notices: Notices, closed: (window: BaseWindow) => void): WindowList {
  const recorded = new Set<BaseWindow>()
  const known = new WeakMap<BaseWindow, Known>()
  const closing = new WeakSet<BaseWindow>()
  /** Windows in the order they last had focus, the latest at the end; the first one recorded stands at the start. */
  let focused: BaseWindow[] = []
  let ordinary: BaseWindow | undefined
  let everRecorded = false
  let toldFocus: number | undefined

  const isPopup = (window: BaseWindow): boolean => known.get(window)?.popup ?? host.windowType?.(window) === 'popup'
  const live = (window: BaseWindow): boolean => recorded.has(window) && !window.isDestroyed()

  function focus (window: BaseWindow): void {
    if (window.isDestroyed()) return
    focused = [...focused.filter((other) => other !== window && !other.isDestroyed()), window]
    if (!isPopup(window)) ordinary = window
    const id = known.get(window)?.id
    // A window with no tab just now is told of too: it was announced, and is not yet closed.
    if (id === undefined || id === toldFocus) return
    toldFocus = id
    notices.tell('window-focused', window)
  }

  function watch (window: BaseWindow): void {
    const id = window.id
    known.set(window, { id, popup: isPopup(window) })
    window.on('focus', () => { focus(window) })
    // Ahead of the shell's own listener, which removes the window's tabs: they go because the window does. Only for
    // the length of this event, since a close can be held back.
    window.prependListener('close', () => {
      closing.add(window)
      queueMicrotask(() => { closing.delete(window) })
    })
    window.once('closed', () => {
      recorded.delete(window)
      focused = focused.filter((other) => other !== window)
      closed(window)
      notices.tell('window-closed', id)
    })
  }

  function record (window: BaseWindow): void {
    if (window.isDestroyed() || recorded.has(window)) return
    const first = !known.has(window)
    if (first) watch(window)
    recorded.add(window)
    const own = known.get(window)!
    if (focused.length === 0) focused = [window]
    if (ordinary === undefined && !own.popup) ordinary = window
    // The first window a session has is where the person already is: no change of focus to tell.
    if (!everRecorded) toldFocus = own.id
    everRecorded = true
    if (first) notices.tell('window-added', window)
    // A window that has the focus already sends no event for it.
    if (window.isFocused()) focus(window)
  }

  /** The window last focused, while it is open: none when it holds no tab. Only its closing gives way to the one before. */
  function current (): BaseWindow | undefined {
    const last = [...focused].reverse().find((window) => !window.isDestroyed())
    if (last === undefined) return [...recorded].reverse().find(live)
    return live(last) ? last : undefined
  }

  return {
    all: () => [...recorded].filter(live),
    has: (window) => recorded.has(window),
    byId: (id) => [...recorded].find((window) => live(window) && known.get(window)?.id === id),
    idOf: (window) => known.get(window)!.id,
    isClosing: (window) => window.isDestroyed() || closing.has(window),
    record,
    forget: (window) => { recorded.delete(window) },
    focus,
    current,
    lastOrdinary: () => ordinary !== undefined && live(ordinary) ? ordinary : undefined
  }
}

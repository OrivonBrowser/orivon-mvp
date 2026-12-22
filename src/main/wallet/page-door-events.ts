// What a door's listeners hear, kept per page and handed over when its long poll asks (`door.wait`). There is no push channel to a page, so a listener's existence starts the poll.
// A page keeps what it was last told (the Crypto's `state`); a change in the wallet marks its origin as touched, and the poll then asks the Crypto what the page is owed, as the
// page itself. While any page of a door waits, one tick for that door asks the Crypto what changes by itself (a chain that moved), never one for each tab, and no tick runs while
// nobody listens, so a Crypto's host that sleeps is not woken for a page that listens to nothing.
import { fail } from '../../broker/errors.js'
import type { PlainValue } from '../../wallet/crypto.js'

/** Longer than this and a wait would outlive the page's own budget for it (`TIMEOUT_MS.compatEvents`). */
export const DOOR_WAIT_MS = 25_000
/** How often a door with a waiting page is asked what changed by itself. */
export const DOOR_TICK_MS = 5_000

export interface DoorEvent { readonly name: string, readonly value: unknown }

export interface DoorPoll {
  readonly tab: unknown
  /** The frame the wait came from; only the tab's top frame has a door to wait on. */
  readonly frame: unknown
  readonly origin: string
  readonly door: string
  readonly abandoned: AbortSignal
  /** The events owed to the page told `told`, and what it is told with them; undefined when it could not be looked for now. */
  readonly watch: (told: PlainValue) => Promise<{ readonly events: readonly DoorEvent[], readonly told: PlainValue | undefined } | undefined>
}

export interface DoorEvents {
  /** An answer just told this page `told`: what a later change is measured against. */
  readonly told: (tab: unknown, origin: string, door: string, told: PlainValue) => void
  /** Waits for events for one page: the events owed, or null when the wait ended with none. One wait per tab and door: a new one ends the old. */
  readonly poll: (request: DoorPoll) => Promise<readonly DoorEvent[] | null>
  /** The connections or grants of `origin` (every origin when left out) may have changed. */
  readonly touched: (origin?: string) => void
}

export interface DoorEventsOptions {
  readonly tick: (door: string) => Promise<string | undefined>
  readonly waitMs?: number
  readonly tickMs?: number
}

/** The tab as far as this reads it. A test double needs none of it. */
interface Tab {
  readonly mainFrame?: unknown
  on?: (event: 'did-start-navigation', listener: (details: { isMainFrame?: boolean, isSameDocument?: boolean }) => void) => unknown
  once?: (event: 'destroyed', listener: () => void) => unknown
  removeListener?: (event: 'did-start-navigation' | 'destroyed', listener: (...args: never[]) => void) => unknown
}

interface Page {
  readonly origin: string
  readonly door: string
  told: PlainValue
  dirty: boolean
  released: boolean
  /** Counts the answers that told the page something, so a look made before one is not believed over it. */
  version: number
  /** Ends the wait in progress, as one that found nothing. */
  end: (() => void) | undefined
  wake: (() => void) | undefined
  release: () => void
}

interface Ticking {
  timer: ReturnType<typeof setInterval> | undefined
  waiting: number
  running: boolean
  last: string | undefined
}

const merged = (held: PlainValue, told: PlainValue): PlainValue => {
  const object = (value: PlainValue): boolean => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)
  return object(held) && object(told) ? { ...held as Record<string, PlainValue>, ...told as Record<string, PlainValue> } : told
}

export function createDoorEvents (options: DoorEventsOptions): DoorEvents {
  const waitMs = options.waitMs ?? DOOR_WAIT_MS
  const tickMs = options.tickMs ?? DOOR_TICK_MS
  const pages = new Map<unknown, Map<string, Page>>()
  const ticks = new Map<string, Ticking>()

  function mark (page: Page): void {
    page.dirty = true
    page.wake?.()
  }
  const everyPage = (): Page[] => [...pages.values()].flatMap((byDoor) => [...byDoor.values()])

  function create (tab: unknown, origin: string, door: string): Page {
    const contents = tab as Tab
    const byDoor = pages.get(tab) ?? new Map<string, Page>()
    pages.set(tab, byDoor)
    const page: Page = {
      origin, door, told: null, dirty: false, released: false, version: 0, end: undefined, wake: undefined,
      release: () => {
        if (page.released) return
        page.released = true
        contents.removeListener?.('did-start-navigation', leaves)
        contents.removeListener?.('destroyed', gone)
        if (byDoor.get(door) === page) byDoor.delete(door)
        if (byDoor.size === 0 && pages.get(tab) === byDoor) pages.delete(tab)
        page.end?.()
      }
    }
    // A new document owns nothing of the one before it.
    const leaves = (details: { isMainFrame?: boolean, isSameDocument?: boolean }): void => { if (details.isMainFrame === true && details.isSameDocument !== true) page.release() }
    const gone = (): void => { page.release() }
    contents.on?.('did-start-navigation', leaves)
    contents.once?.('destroyed', gone)
    byDoor.set(door, page)
    return page
  }

  function pageOf (tab: unknown, origin: string, door: string): Page {
    const held = pages.get(tab)?.get(door)
    if (held !== undefined && held.origin === origin && !held.released) return held
    held?.release()
    return create(tab, origin, door)
  }

  async function ticked (door: string, ticking: Ticking): Promise<void> {
    if (ticking.running) return
    ticking.running = true
    try {
      const now = await options.tick(door)
      if (now === undefined || now === ticking.last) return
      ticking.last = now
      for (const page of everyPage()) if (page.door === door) mark(page)
    } finally {
      ticking.running = false
    }
  }

  function watching (door: string): () => void {
    const ticking = ticks.get(door) ?? { timer: undefined, waiting: 0, running: false, last: undefined }
    ticks.set(door, ticking)
    ticking.waiting += 1
    ticking.timer ??= setInterval(() => { void ticked(door, ticking) }, tickMs) // orivon:floating-ok -- tick handles its own failure and answers undefined
    return () => {
      ticking.waiting -= 1
      if (ticking.waiting > 0) return
      clearInterval(ticking.timer)
      ticking.timer = undefined
    }
  }

  async function poll (request: DoorPoll): Promise<readonly DoorEvent[] | null> {
    const { tab, frame, origin, door, abandoned } = request
    const top = (tab as Tab).mainFrame
    if (top !== undefined && top !== frame) throw fail('denied', 'only the top frame of a tab has a door to wait on')
    const page = pageOf(tab, origin, door)
    page.end?.()
    const ended = new AbortController()
    const mine = (): void => { ended.abort() }
    page.end = mine
    const stop = (): void => { ended.abort() }
    abandoned.addEventListener('abort', stop)
    if (abandoned.aborted) stop()
    const deadline = Date.now() + waitMs
    const done = watching(door)
    const over = (): boolean => ended.signal.aborted || page.released
    try {
      for (;;) {
        if (over()) return null
        if (page.dirty || page.told === null) {
          page.dirty = false
          const before = page.version
          const looked = await request.watch(page.told)
          if (over()) {
            page.dirty = true
            return null
          }
          if (looked === undefined) {
            // The page is owed nothing it cannot be sure of: the next wait looks again.
            page.dirty = true
            return null
          }
          if (page.version !== before) {
            page.dirty = true
            continue
          }
          if (looked.told !== undefined) page.told = merged(page.told, looked.told)
          if (looked.events.length > 0) return looked.events
          if (page.dirty) continue
        }
        const left = deadline - Date.now()
        if (left <= 0) return null
        const woken = await new Promise<boolean>((resolve) => {
          const settle = (value: boolean): void => {
            clearTimeout(timer)
            ended.signal.removeEventListener('abort', abort)
            page.wake = undefined
            resolve(value)
          }
          const timer = setTimeout(() => { settle(false) }, left)
          const abort = (): void => { settle(false) }
          ended.signal.addEventListener('abort', abort, { once: true })
          page.wake = () => { settle(true) }
        })
        if (!woken) return null
      }
    } finally {
      done()
      abandoned.removeEventListener('abort', stop)
      if (page.end === mine) page.end = undefined
    }
  }

  return {
    told (tab, origin, door, told) {
      const held = pages.get(tab)?.get(door)
      if (held !== undefined && !held.released && held.origin !== origin) return
      const page = pageOf(tab, origin, door)
      page.told = merged(page.told, told)
      page.version += 1
    },
    poll,
    touched (origin) {
      for (const page of everyPage()) if (origin === undefined || page.origin === origin) mark(page)
    }
  }
}

// The page-side half of `<orivon-mark>`: finds a page's elements, draws what main decides into each (./mark-face.ts), reports
// a press the person made, and fires the page's `orivon-mark-change` event when its result changes. It runs in the isolated
// world of a tab's top frame, exposes nothing to the page, and stays inert until main says: the only way in is main's message
// on MARK_FEED_CHANNEL, which a page cannot send. It decides nothing about a mark: which subject an element names is all it tells
// main, and what main sends back is read again before it is drawn.
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { MARK_FEED_CHANNEL, MARK_WATCH_CHANNEL } from '../main/channels.js'
import { MARK_LIMITS } from '../contracts/index.js'
import type { MarkResult, MarkSize } from '../contracts/index.js'
import { MAX_ITEMS, MAX_SLOT, MAX_VERSION, readDraw } from '../trust/mark-draw.js'
import type { MarkSubject, MarkWatchMessage } from '../trust/mark-draw.js'
import { createFace } from './mark-face.js'
import type { Face } from './mark-face.js'
import { markGuardCss } from './mark-guard.js'

/** Scans run at most this often, so a page that rewrites its DOM all the time stays cheap. */
export const SCAN_THROTTLE_MS = 500
/** Elements drawn in one document; one past them is left as the page wrote it. */
export const MAX_TRACKED = 256
/** A press is told to main at most this often. */
const PRESS_GAP_MS = 300

/** An element as the watcher reads it. */
export interface MarkHost {
  getAttribute: (name: string) => string | null
}

/** Everything the watcher touches outside itself; a test stands its own in, since the unit tests run with no DOM. */
export interface MarkWatchEnv {
  /** The page's `<orivon-mark>` elements now, in document order. */
  readonly hosts: () => ArrayLike<MarkHost>
  /** The face of an element: the same one for the same element. `press` is told only of the person's own presses. */
  readonly face: (host: MarkHost, press: () => void) => Face
  readonly send: (message: MarkWatchMessage) => void
  /** Fires `orivon-mark-change` on the element at `index` among `hosts()`, in the page's own world. */
  readonly changed: (index: number, result: MarkResult) => void
  /** Puts the guard sheet in; called once, when main turns the watcher on. */
  readonly guard: () => void
  /** Starts watching the document for changes and calls `run` when it does; returns the way to stop. */
  readonly observe: (run: () => void) => () => void
  readonly now: () => number
  readonly later: (run: () => void, ms: number) => () => void
}

export interface MarkWatch {
  /** Main turned the watcher on for this document. */
  readonly config: (doc: string) => void
  readonly draw: (doc: string, draws: readonly unknown[]) => void
  readonly pulse: (doc: string) => void
  /** The document changed in a way a scan should look at. */
  readonly nudge: () => void
}

interface Tracked {
  readonly host: MarkHost
  readonly slot: number
  face: Face
  /** The version of the last naming told to main; a draw for another is for the element that had this place before. */
  version: number
  of: string | undefined
  size: MarkSize
  draw: ReturnType<typeof readDraw>
  result: string | undefined
}

const NO_FACE: Face = { intact: () => false, rebuild: () => undefined, draw: () => undefined, clear: () => undefined, pulse: () => undefined }

export function createMarkWatch (env: MarkWatchEnv): MarkWatch {
  let doc: string | undefined
  let stop: (() => void) | undefined
  let cancel: (() => void) | undefined
  let lastScan = Number.NEGATIVE_INFINITY
  let lastPress = Number.NEGATIVE_INFINITY
  let next = 0
  let versions = 0
  const free: number[] = []
  const tracked = new Map<MarkHost, Tracked>()
  const bySlot = new Map<number, Tracked>()

  function press (entry: Tracked): void {
    const now = env.now()
    if (doc === undefined || now - lastPress < PRESS_GAP_MS || tracked.get(entry.host) !== entry) return
    lastPress = now
    env.send({ type: 'press', doc, slot: entry.slot })
  }

  function track (host: MarkHost): Tracked | undefined {
    const slot = free.pop() ?? (next <= MAX_SLOT ? next++ : undefined)
    if (slot === undefined) return undefined
    const entry: Tracked = { host, slot, face: NO_FACE, version: 0, of: undefined, size: 'm', draw: undefined, result: undefined }
    entry.face = env.face(host, () => { press(entry) })
    tracked.set(host, entry)
    bySlot.set(slot, entry)
    return entry
  }

  function scan (): void {
    if (doc === undefined) return
    lastScan = env.now()
    const hosts = env.hosts()
    const present = new Set<MarkHost>()
    const told: MarkSubject[] = []
    for (let index = 0; index < hosts.length && present.size < MAX_TRACKED; index++) present.add(hosts[index]!)
    // The places of elements the page removed are free before new ones take any.
    for (const [host, entry] of tracked) {
      if (present.has(host)) continue
      // The drawing stays in the detached element otherwise, and a page that puts it back with another subject shows the old one.
      entry.face.clear()
      tracked.delete(host)
      bySlot.delete(entry.slot)
      free.push(entry.slot)
    }
    for (const host of present) {
      const entry = tracked.get(host) ?? track(host)
      if (entry === undefined) continue
      const of = (host.getAttribute('of') ?? '').slice(0, MARK_LIMITS.subjectChars + 1)
      const size: MarkSize = host.getAttribute('size') === 's' ? 's' : 'm'
      // A page that took the span out of its element gets a fresh one with what was drawn.
      if (entry.draw !== undefined && !entry.face.intact()) entry.face.rebuild()
      if (entry.of !== of) {
        if (entry.of !== undefined) entry.face.clear()
        versions = versions % MAX_VERSION + 1
        entry.of = of
        entry.version = versions
        entry.size = size
        entry.draw = undefined
        entry.result = undefined
        told.push({ slot: entry.slot, v: entry.version, of, size })
      } else if (entry.size !== size) {
        entry.size = size
        if (entry.draw !== undefined) entry.face.draw(entry.draw, size)
      }
    }
    for (let start = 0; start < told.length; start += MAX_ITEMS) env.send({ type: 'subjects', doc, items: told.slice(start, start + MAX_ITEMS) })
  }

  function nudge (): void {
    if (doc === undefined || cancel !== undefined) return
    cancel = env.later(() => { cancel = undefined; scan() }, Math.max(0, lastScan + SCAN_THROTTLE_MS - env.now()))
  }

  /** The element at the slot's place among the page's, for the event to be fired on. */
  function indexOf (entry: Tracked): number {
    const hosts = env.hosts()
    for (let index = 0; index < hosts.length; index++) if (hosts[index] === entry.host) return index
    return -1
  }

  return {
    nudge,
    config (id) {
      stop?.()
      doc = id
      stop = env.observe(nudge)
      env.guard()
      scan()
    },
    draw (id, draws) {
      if (id !== doc) return
      for (const raw of draws) {
        const draw = readDraw(raw)
        const entry = draw === undefined ? undefined : bySlot.get(draw.slot)
        if (draw === undefined || entry === undefined || entry.of === undefined || draw.v !== entry.version) continue
        entry.draw = draw
        entry.face.draw(draw, entry.size)
        if (draw.result === undefined) continue
        const text = JSON.stringify(draw.result)
        const index = text === entry.result ? -1 : indexOf(entry)
        entry.result = text
        if (index >= 0) env.changed(index, draw.result)
      }
    },
    pulse (id) {
      if (id !== doc) return
      for (const entry of tracked.values()) if (entry.draw !== undefined) entry.face.pulse()
    }
  }
}

/** Runs in the page's own world, where the element's listeners are; `executeInMainWorld` copies `detail` across. Self-contained, because only its source crosses. */
function fireChange (index: number, detail: unknown): void {
  document.getElementsByTagName('orivon-mark')[index]?.dispatchEvent(new CustomEvent('orivon-mark-change', { detail, bubbles: true }))
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Installed for a tab's top frame at an http(s) address (`./ordinary-tab.ts`); a page cannot ask it for anything. */
export function installMarkWatch (): void {
  if (typeof document === 'undefined') return
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return
  if (window.top !== window) return

  // Not crypto.randomUUID(): it exists only in a secure context, and a plain http page would lose the whole preload to a TypeError.
  const attr = `o${Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
  const send = (message: MarkWatchMessage): void => { ipcRenderer.send(MARK_WATCH_CHANNEL, message) }
  const watch = createMarkWatch({
    hosts: () => document.getElementsByTagName('orivon-mark'),
    face: (host, press) => createFace(host as HTMLElement, attr, press),
    send,
    changed: (index, result) => { contextBridge.executeInMainWorld({ func: fireChange, args: [index, result] }) },
    guard: () => { webFrame.insertCSS(markGuardCss(attr), { cssOrigin: 'user' }) },
    observe: (run) => {
      const observer = new MutationObserver(run)
      observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['of', 'size'] })
      return () => { observer.disconnect() }
    },
    now: () => Date.now(),
    later: (run, ms) => {
      const timer = setTimeout(run, ms)
      return () => { clearTimeout(timer) }
    }
  })

  ipcRenderer.on(MARK_FEED_CHANNEL, (_event, message: unknown) => {
    if (!isRecord(message) || typeof message['doc'] !== 'string') return
    if (message['type'] === 'config') watch.config(message['doc'])
    else if (message['type'] === 'draw' && Array.isArray(message['draws'])) watch.draw(message['doc'], message['draws'])
    else if (message['type'] === 'pulse') watch.pulse(message['doc'])
  })
  document.addEventListener('DOMContentLoaded', watch.nudge)
  window.addEventListener('load', watch.nudge)
  send({ type: 'hello' })
}

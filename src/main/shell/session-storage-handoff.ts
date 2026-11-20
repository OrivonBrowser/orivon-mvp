// Tied to Electron through the tab's `WebContents` and the main process's IPC. When a tab's view is replaced by another view of
// the same origin (the swap that gives a site the app flag), the page's sessionStorage is read from the view being left, and held
// for the new view until its first document asks for it: the top frame's preload, before any script of the page runs
// (`../../preload/session-storage-handoff.ts` is the other half). Why the page's own view is not simply kept: ./DESIGN.md.
import { ipcMain } from 'electron'
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { parseStorageEntries, restoreConsumed, StorageHandoff } from './session-storage-snapshot.js'
import type { StorageEntries, StorageSnapshot } from './session-storage-snapshot.js'
import type { ShellInstaller } from './shell-installers.js'

/** Main to the top frame: send the sessionStorage (the preload holds the same names; a unit test keeps them equal). */
export const SESSION_STORAGE_READ_CHANNEL = 'orivon-session-storage:read'
/** The top frame to main: the sessionStorage, answering a read. */
export const SESSION_STORAGE_REPORT_CHANNEL = 'orivon-session-storage:report'
/** The top frame to main, synchronously, as its document starts: the entries held for it, or null. */
export const SESSION_STORAGE_TAKE_CHANNEL = 'orivon-session-storage:take'
/** An argument of a view built to receive a snapshot: only such a view's preload asks, so no other document pays a synchronous call. */
export const SESSION_STORAGE_CARRY_FLAG = '--orivon-session-storage-carry'

/** How long a swap waits for the page being left to answer, before it goes on without its storage. *Provisional*: a page answers in a few milliseconds when its script thread is free. */
export const READ_TIMEOUT_MS = 500

const handoff = new StorageHandoff<WebContents>()

interface Read {
  readonly contents: WebContents
  readonly origin: string
  readonly settle: (snapshot: StorageSnapshot | undefined) => void
}
const reads = new Map<number, Read>()
let lastRead = 0

/** Whether the page `contents` shows is of `target`'s origin: only then is its sessionStorage the one a page at `target` would have kept. */
export function showsOriginOf (contents: WebContents, target: string): boolean {
  const origin = originFromUrl(target)
  return origin !== null && !contents.isDestroyed() && originFromUrl(contents.getURL()) === origin
}

/**
 * What the page `contents` shows keeps in sessionStorage when it is of the origin of `target` (`showsOriginOf`), or undefined: it holds nothing,
 * did not answer in time, or holds more than Chromium allows.
 */
export function readSessionStorage (contents: WebContents, target: string): Promise<StorageSnapshot | undefined> {
  const origin = originFromUrl(target)
  if (origin === null || !showsOriginOf(contents, target)) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    const id = ++lastRead
    const settle = (snapshot: StorageSnapshot | undefined): void => {
      clearTimeout(timer)
      reads.delete(id)
      resolve(snapshot)
    }
    const timer = setTimeout(() => {
      console.warn(`[shell] a page's sessionStorage was not read in ${String(READ_TIMEOUT_MS)} ms: the view that replaces it starts without it`)
      settle(undefined)
    }, READ_TIMEOUT_MS)
    reads.set(id, { contents, origin, settle })
    try {
      contents.send(SESSION_STORAGE_READ_CHANNEL, id)
    } catch {
      settle(undefined)
    }
  })
}

/** What the top frame of `sender` answered to a read (its sessionStorage now, and what its document began with), kept when it is the answer to one asked of that frame and its document is of the origin read. */
export function takeStorageReport (sender: WebContents, senderFrame: unknown, payload: unknown): void {
  if (senderFrame === null || senderFrame === undefined || senderFrame !== sender.mainFrame) return
  if (typeof payload !== 'object' || payload === null) return
  const { id, entries, atStart } = payload as { id?: unknown, entries?: unknown, atStart?: unknown }
  const read = typeof id === 'number' ? reads.get(id) : undefined
  if (read === undefined || read.contents !== sender) return
  if (originFromUrl((senderFrame as { url: string }).url) !== read.origin) {
    read.settle(undefined)
    return
  }
  const parsed = parseStorageEntries(entries)
  if (!parsed.ok) {
    console.warn(`[shell] a page's sessionStorage is not carried to the view that replaces it: ${parsed.why}`)
    read.settle(undefined)
    return
  }
  // The page's document began with `atStart`: what its first run removed since is given back, as a run again would find it.
  const began = atStart === undefined ? undefined : parseStorageEntries(atStart)
  if (began !== undefined && !began.ok) console.warn(`[shell] what a page's document began with in sessionStorage is not carried: ${began.why}`)
  const carried = restoreConsumed(began?.ok === true ? began.entries : [], parsed.entries)
  read.settle(carried.length === 0 ? undefined : { origin: read.origin, entries: carried })
}

/** Holds `snapshot` for the first document the view `contents` loads, until that load ends. */
export function holdSessionStorage (contents: WebContents, snapshot: StorageSnapshot): void {
  handoff.hold(contents, snapshot)
  contents.once('did-stop-loading', () => { handoff.drop(contents) })
}

/** The entries held for `sender`'s top frame, once, when its document is of the origin they were read from; null otherwise. A frame
 * with no committed address yet is the empty document a view starts with, whose preload runs before the page's: it is no page, so
 * it takes nothing and does not end the hold. */
export function takeHeldStorage (sender: WebContents, senderFrame: unknown): StorageEntries | null {
  if (senderFrame === null || senderFrame === undefined || senderFrame !== sender.mainFrame) return null
  const url = (senderFrame as { url: string }).url
  if (url === '' || url === 'about:blank') return null
  return handoff.take(sender, originFromUrl(url)) ?? null
}

export const installSessionStorageHandoff: ShellInstaller = {
  name: 'session-storage-handoff',
  install: () => {
    ipcMain.on(SESSION_STORAGE_REPORT_CHANNEL, (event, payload: unknown) => { takeStorageReport(event.sender, event.senderFrame, payload) })
    // Always answered: a renderer waits on a synchronous call until it is.
    ipcMain.on(SESSION_STORAGE_TAKE_CHANNEL, (event) => {
      try {
        event.returnValue = takeHeldStorage(event.sender, event.senderFrame)
      } catch {
        event.returnValue = null
      }
    })
  }
}

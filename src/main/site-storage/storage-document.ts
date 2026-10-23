// A hidden document of a site's own origin, so that origin's browser storage can be read and written with the
// web platform's own API, in the session the site itself runs in. See README.md's Design notes.
import { WebContentsView } from 'electron'
import type { Session, WebContents } from 'electron'
import { lockNavigation } from '../shell/lock-navigation.js'

const EMPTY_DOCUMENT = 'data:text/html,<!DOCTYPE html><html><head><title></title></head><body></body></html>'

/** The isolated world every call runs in. Others in use: storage estimate 1000, leaving fullscreen 1001, page tools 1002, find 1003. */
export const STORAGE_WORLD_ID = 1004

/** How long one `run` may take before it is given up. */
export const RUN_TIMEOUT_MS = 30_000

export interface StorageDocument {
  /** Runs `code` in the document's isolated world and resolves with what it evaluates to (a promise is awaited). */
  run: (code: string) => Promise<unknown>
  /** Destroys the document. Idempotent. */
  close: () => void
}

const openContents = new Set<WebContents>()
const held = new Map<string, Promise<void>>()
const heldOrigins = new Set<string>()

/** Whether `contents` is one of these documents, so a check that counts a site's pages can leave it out. */
export function isStorageDocument (contents: WebContents): boolean {
  return openContents.has(contents)
}

/** Whether a document for `origin` is open now. */
export function storageDocumentOpen (origin: string): boolean {
  return heldOrigins.has(origin)
}

/** Waits for the document before it for `origin`, then marks `origin` held. Returns what releases it. */
async function takeTurn (origin: string): Promise<() => void> {
  const before = held.get(origin) ?? Promise.resolve()
  let release = (): void => {}
  const mine = new Promise<void>((resolve) => { release = resolve })
  const tail = before.then(async () => await mine)
  held.set(origin, tail)
  await before
  heldOrigins.add(origin)
  return () => {
    heldOrigins.delete(origin)
    release()
    if (held.get(origin) === tail) held.delete(origin)
  }
}

/**
 * Opens a hidden, offscreen document whose origin is `origin`, in `session`, and checks it settled there. One per
 * origin at a time: a second call waits for the first to close. It changes nothing on `session`, which may be the
 * shared default one.
 */
export async function openStorageDocument (session: Session, origin: string): Promise<StorageDocument> {
  const release = await takeTurn(origin)
  let contents: WebContents | undefined
  // Held so the wrapper is not collected while its web contents is in use.
  let view: WebContentsView | undefined
  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    view = undefined
    if (contents !== undefined) {
      openContents.delete(contents)
      try {
        if (!contents.isDestroyed()) contents.close()
      } catch { /* already gone */ }
    }
    release()
  }
  try {
    view = new WebContentsView({
      webPreferences: {
        session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        offscreen: true,
        backgroundThrottling: false,
        // Nobody watches this document: a native alert box could never be answered.
        disableDialogs: true
      }
    })
    contents = view.webContents
    openContents.add(contents)
    contents.setAudioMuted(true)
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    lockNavigation(contents)
    const opened = contents
    const gone = new Promise<never>((_resolve, reject) => {
      opened.once('render-process-gone', (_event, details) => { reject(new Error(`the storage document's renderer is gone: ${details.reason}`)) })
    })
    // Never awaited on its own: only a run races it, and an unhandled rejection must not escape before one does.
    gone.catch(() => {})

    // One limit for the load and for every run.
    const withLimit = async <T>(work: Promise<T>): Promise<T> => {
      let timer: NodeJS.Timeout | undefined
      const timedOut = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { reject(new Error(`the storage document did not answer within ${String(RUN_TIMEOUT_MS)} ms`)) }, RUN_TIMEOUT_MS)
      })
      try {
        return await Promise.race([work, gone, timedOut])
      } finally {
        clearTimeout(timer)
      }
    }

    await withLimit(opened.loadURL(EMPTY_DOCUMENT, { baseURLForDataURL: `${origin}/` }))
    const run = async (code: string): Promise<unknown> => await withLimit(opened.executeJavaScriptInIsolatedWorld(STORAGE_WORLD_ID, [{ code }]))
    const settled = await run('self.origin')
    if (settled !== origin) throw new Error(`the storage document settled at ${String(settled)}, not the requested ${origin}`)
    return { run, close }
  } catch (error) {
    close()
    throw error
  }
}

// Asking one page whether it objects to being unloaded, without unloading it.
//
// `close({ waitForBeforeUnload: true })` runs the page's `beforeunload`, and Electron's private
// `-before-unload-fired` carries the answer: preventing it keeps the page alive either way, so a
// window can ask every page before anything is destroyed. Electron also gives the page a user
// activation for that call, so Chromium's own rule ("only a page the person touched may ask") does
// not hold here: a page is asked only once the person has pressed into it, which `watchTouch` notes.
import type { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import type { TabRecord } from '../tab-types.js'

/** A page that has not answered by now is taken to object: it is busy, and may hold the work the question is for. */
export const ANSWER_LIMIT_MS = 1500
/** Chromium stops waiting for a handler after half a second and says "proceed" for it. A yes that took nearly that long may be that one, not the page's. */
export const OWN_ANSWER_MS = 400

/** A page with no handler is destroyed at once by the call above, so it is given one, in its own world: the only thing a page can take from it is its own answer. */
const KEEP = 'addEventListener("beforeunload", () => {}, { once: true })'

/** What Chromium counts as a press that activates a page, and no browser shortcut. */
const PRESSES: ReadonlySet<string> = new Set(['mouseDown', 'touchStart', 'gestureTap'])
const NOT_PRESSES: ReadonlySet<string> = new Set(['Control', 'Shift', 'Alt', 'Meta', 'Escape', 'AltGraph'])

const touched = new WeakSet<WebContents>()
const inFlight = new WeakMap<WebContents, Promise<boolean>>()

/** Notes that the person pressed into the page now shown; a new document starts untouched. */
export function watchTouch (contents: WebContents): void {
  contents.on('input-event', (_event, input) => { if (PRESSES.has(input.type)) touched.add(contents) })
  // A press in a frame from another site, which runs in a process of its own, raises no `input-event`; this one it does.
  contents.on('before-mouse-event', (_event, input) => { if (input.type === 'mouseDown') touched.add(contents) })
  contents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown' || NOT_PRESSES.has(input.key)) return
    // With Control or Command only paste and cut change a page; the rest are shortcuts, the one that closes this tab among them.
    if ((input.control || input.meta) && !['v', 'x'].includes(input.key.toLowerCase())) return
    touched.add(contents)
  })
  // Not `did-navigate`, which a tab has as many listeners for as its ceiling allows (`TAB_LISTENER_ROOM`).
  contents.on('did-frame-navigate', (_event, _url, _code, _status, isMainFrame) => { if (isMainFrame) touched.delete(contents) })
}

/** Whether closing this tab has to ask its page first. Never wakes or loads anything: a tab with no live page of a website's own closes at once. */
export function mayObject (record: TabRecord): boolean {
  if (record.sleeping != null || record.crashed != null || record.isDashboardTab || record.internalPage !== null) return false
  const contents: WebContents | undefined = record.view.webContents
  return contents !== undefined && touched.has(contents) && !contents.isDestroyed() && !contents.isCrashed()
}

/** Whether a `will-prevent-unload` raised now belongs to this question rather than to a navigation. */
export function closeAsking (contents: WebContents): boolean {
  return inFlight.has(contents)
}

/** True when the page objects to being unloaded, or does not say. The page stays alive whatever it says. */
export function askPage (contents: WebContents): Promise<boolean> {
  const running = inFlight.get(contents)
  if (running !== undefined) return running
  const answer = new Promise<boolean>((resolve) => {
    // Electron's own event, not in its types.
    const events = contents as unknown as EventEmitter
    let settled = false
    let askedAt = 0
    const settle = (objects: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(limit)
      events.removeListener('-before-unload-fired', fired)
      events.removeListener('destroyed', gone)
      inFlight.delete(contents)
      resolve(objects)
    }
    const fired = (event: { preventDefault: () => void }, proceed: boolean): void => {
      event.preventDefault()
      settle(!proceed || performance.now() - askedAt >= OWN_ANSWER_MS)
    }
    const gone = (): void => { settle(false) }
    const limit = setTimeout(() => { settle(true) }, ANSWER_LIMIT_MS)
    events.on('-before-unload-fired', fired)
    events.on('destroyed', gone)
    const close = (): void => {
      if (settled || contents.isDestroyed()) return
      askedAt = performance.now()
      contents.close({ waitForBeforeUnload: true })
    }
    contents.mainFrame.executeJavaScript(KEEP).then(close, close)
  })
  inFlight.set(contents, answer)
  return answer
}

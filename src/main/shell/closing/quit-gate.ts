// Holding a window's close, or the browser's quit, until the pages with unsaved work have been
// asked. A quit is held in `before-quit` by the first listener there, so the others can tell
// (`quitHeld`) that nothing is ending yet. A system that is shutting down or a termination
// signal is never made to wait.
import type { App, PowerMonitor } from 'electron'
import type { ShellWindow } from '../window-registry.js'
import { askWindow, hasPagesToAsk, showAsked } from './ask-window.js'

/** A shutdown can be called off; after this long it no longer lets a close go unasked. */
const SHUTDOWN_HOLDS_MS = 60_000

const approved = new WeakSet<ShellWindow>()
const closing = new WeakSet<ShellWindow>()
let windows: () => readonly ShellWindow[] = () => []
let quit: () => void = () => {}
let quitApproved = false
let quitAsking = false
let held = false
let endingUntil = 0

const systemEnding = (): boolean => Date.now() < endingUntil

/** Whether the system is ending the session, or a signal asked this process to end. */
export function systemIsEnding (): boolean {
  return systemEnding()
}

/** The system is ending the session: nothing may wait for an answer. */
export function noteSystemEnding (): void {
  endingUntil = Math.max(endingUntil, Date.now() + SHUTDOWN_HOLDS_MS)
}

/** True while the `before-quit` being dispatched is one that was held: listeners after the first one do nothing with it. */
export function quitHeld (): boolean {
  return held
}

/** For a window's `close`: true when the close is held, to be repeated once its pages have been asked. */
export function holdWindowClose (event: { preventDefault: () => void }, shell: ShellWindow): boolean {
  if (quitApproved || approved.has(shell) || systemEnding() || !hasPagesToAsk(shell)) return false
  event.preventDefault()
  if (closing.has(shell)) {
    showAsked(shell)
    return true
  }
  closing.add(shell)
  void askWindow(shell).then((leave) => {
    closing.delete(shell)
    if (!leave || shell.window.isDestroyed()) return
    approved.add(shell)
    shell.window.close()
  }).catch((error: unknown) => {
    closing.delete(shell)
    console.error('[shell] asking before closing the window failed:', error)
  })
  return true
}

async function askEveryWindow (open: readonly ShellWindow[]): Promise<boolean> {
  for (const shell of open) {
    if (!shell.window.isDestroyed() && !await askWindow(shell)) return false
  }
  return true
}

/** Runs `then` at once when no page has to be asked; otherwise after every window let go, and never when one did not. */
export function whenPagesAllow (then: () => void): void {
  const open = windows().filter(hasPagesToAsk)
  if (quitApproved || systemEnding() || open.length === 0) {
    then()
    return
  }
  if (quitAsking) return
  quitAsking = true
  void askEveryWindow(open).then((leave) => {
    quitAsking = false
    if (!leave) return
    quitApproved = true
    then()
  }).catch((error: unknown) => {
    quitAsking = false
    console.error('[shell] asking before quitting failed:', error)
  })
}

function onBeforeQuit (event: { preventDefault: () => void }): void {
  held = false
  if (quitApproved || systemEnding()) return
  if (!windows().some(hasPagesToAsk)) {
    // The other listeners now end things for good, so this quit is not asked about again, on its second pass or a window's close.
    quitApproved = true
    return
  }
  event.preventDefault()
  held = true
  whenPagesAllow(quit)
}

export interface QuitGateHost {
  readonly app: Pick<App, 'prependListener' | 'quit'>
  readonly windows: () => readonly ShellWindow[]
  readonly powerMonitor?: Pick<PowerMonitor, 'on'>
  readonly signals?: Pick<NodeJS.Process, 'once' | 'platform'>
}

/** Once, after every other listener that has to run ahead of nothing but this one. */
export function installQuitGate (host: QuitGateHost): void {
  windows = host.windows
  quit = () => { host.app.quit() }
  host.app.prependListener('before-quit', onBeforeQuit)
  host.powerMonitor?.on('shutdown', noteSystemEnding)
  if (host.signals === undefined || host.signals.platform === 'win32') return
  // Taking the signal replaces Electron's handler, so the quit is ours to start; `once` leaves a second signal to kill.
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    host.signals.once(signal, () => {
      endingUntil = Number.POSITIVE_INFINITY
      host.app.quit()
    })
  }
}

/** For tests: forgets what one run approved or held. */
export function resetQuitGate (): void {
  windows = () => []
  quitApproved = false
  quitAsking = false
  held = false
  endingUntil = 0
}

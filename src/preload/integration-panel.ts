// The preload of an Account's panel in a confirmation or its setup (src/main/integration-host/confirm-panel.ts), and of nothing else.
// It stands `window.orivonPanel` only in the main frame, and only when the document is exactly the address the browser opened the panel
// at. The panel can read what the operation is, reject it, say how tall it would like to be and hear that the confirmation is ending.
// It cannot confirm: nothing here answers for the person. Every reply is waited for a bounded time, so a browser that does not answer
// leaves the page an error and not a call that never returns. A Tab typed in the panel is the browser's to take (panel-keys.ts) and
// comes back here as a request to move focus to the next control of the panel.
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_PANEL_CHANNEL, INTEGRATION_PANEL_URL_ARGUMENT } from '../main/channels.js'
import { inMainFrame } from './frame.js'
import { moveFocus } from './panel-focus.js'

/** How long a call waits for the browser's reply. */
const REPLY_TIMEOUT_MS = 5_000

const expected = process.argv.find((argument) => argument.startsWith(INTEGRATION_PANEL_URL_ARGUMENT))?.slice(INTEGRATION_PANEL_URL_ARGUMENT.length)

if (inMainFrame() && expected !== undefined && location.href === expected) {
  const ask = async (message: unknown): Promise<unknown> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the browser did not answer')) }, REPLY_TIMEOUT_MS) })
    try {
      return await Promise.race([ipcRenderer.invoke(INTEGRATION_PANEL_CHANNEL, message), late])
    } finally {
      clearTimeout(timer)
    }
  }
  const closers = new Set<() => void>()
  ipcRenderer.on(INTEGRATION_PANEL_CHANNEL, (_event, message: unknown) => {
    const { type, reverse } = (typeof message === 'object' && message !== null ? message : {}) as { type?: unknown, reverse?: unknown }
    if (type === 'tab') { moveFocus(reverse === true); return }
    if (type !== 'close') return
    for (const listener of [...closers]) {
      try { listener() } catch (error) { console.error('[orivon] a panel\'s onClose listener failed', error) }
    }
  })
  contextBridge.exposeInMainWorld('orivonPanel', {
    /** What the operation is: `{ code, facts: { headline, rows, chips }, operationId }`, or null when the panel was opened with no request (an Account's setup). */
    context: async (): Promise<unknown> => await ask({ type: 'context' }),
    /** Rejects the operation; the one answer a panel can give. */
    reject: async (reason?: unknown): Promise<unknown> => await ask({ type: 'reject', reason: typeof reason === 'string' ? reason : '' }),
    /** How tall the panel would like to be, in pixels. The sheet's height never follows it. */
    setHeight: async (px: unknown): Promise<unknown> => await ask({ type: 'height', px }),
    /** Called when the confirmation is ending. Returns the unsubscribe. */
    onClose: (listener: unknown): (() => void) => {
      if (typeof listener !== 'function') return () => {}
      const keep = (): void => { (listener as () => void)() }
      closers.add(keep)
      return () => { closers.delete(keep) }
    }
  })
}

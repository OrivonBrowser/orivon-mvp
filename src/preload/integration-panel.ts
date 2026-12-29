// The preload of an Account's panel in a confirmation or its setup (src/main/integration-host/confirm-panel.ts), and of nothing else.
// It stands `window.orivonPanel` only in the main frame, and only when the document is exactly the address the browser opened the panel
// at. The panel can read what the operation is, reject it, say how tall it would like to be (a page that never says is measured: panel-height.ts), hear that the confirmation is ending, and use
// `secrets`, the three functions of `orivon.secrets` answered for the Account's own principal, which the browser fixed: a call names none, and a
// failure rejects with a plain object carrying `code` and `message`, the only shape that survives the bridge.
// It cannot confirm: nothing here answers for the person. Every reply is waited for a bounded time, so a browser that does not answer
// leaves the page an error and not a call that never returns. A Tab typed in the panel is the browser's to take (panel-keys.ts) and
// comes back here as a request to move focus to the next control of the panel.
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_PANEL_CHANNEL, INTEGRATION_PANEL_URL_ARGUMENT } from '../main/channels.js'
import { inMainFrame } from './frame.js'
import { moveFocus } from './panel-focus.js'
import { createHeightWatch } from './panel-height.js'
import { toOrivonError } from './orivon-error.js'
import type { ResponseEnvelope } from '../contracts/ipc.js'

/** How long a call waits for the browser's reply. */
const REPLY_TIMEOUT_MS = 5_000
/** How long a `secrets` call waits: the first can wait on the OS keyring, which a person may have to unlock. */
const SECRETS_TIMEOUT_MS = 60_000

const expected = process.argv.find((argument) => argument.startsWith(INTEGRATION_PANEL_URL_ARGUMENT))?.slice(INTEGRATION_PANEL_URL_ARGUMENT.length)

if (inMainFrame() && expected !== undefined && location.href === expected) {
  const ask = async (message: unknown, timeoutMs = REPLY_TIMEOUT_MS): Promise<unknown> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the browser did not answer')) }, timeoutMs) })
    try {
      return await Promise.race([ipcRenderer.invoke(INTEGRATION_PANEL_CHANNEL, message), late])
    } finally {
      clearTimeout(timer)
    }
  }
  /** One `secrets` call: the result, or a rejection with the code the browser gave (`unavailable` when it gave none, as when it did not answer). */
  const secretsCall = async (method: string, payload: unknown): Promise<unknown> => {
    let reply: unknown
    try {
      reply = await ask({ type: 'secrets', method, payload }, SECRETS_TIMEOUT_MS)
    } catch {
      throw toOrivonError('unavailable', { message: 'the browser did not answer' })
    }
    const envelope = (typeof reply === 'object' && reply !== null ? reply : {}) as Partial<ResponseEnvelope<unknown>>
    if (envelope.ok === true) return envelope.result
    const failure = envelope as { code?: unknown, message?: unknown, platformCode?: unknown }
    throw toOrivonError(typeof failure.code === 'string' ? failure.code as never : 'unavailable', {
      message: typeof failure.message === 'string' ? failure.message : 'the browser could not do this',
      ...(typeof failure.platformCode === 'string' ? { platformCode: failure.platformCode } : {})
    })
  }
  // A page that never asks for a height has the height of what it draws: the box of its root element is its content's height while the page does not size itself to its window.
  const heightWatch = createHeightWatch({
    measure: () => document.documentElement.getBoundingClientRect().height,
    send: (px) => { void ask({ type: 'height', px, measured: true }).catch(() => {}) },
    schedule: (run, ms) => setTimeout(run, ms),
    clear: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>) }
  })
  const watchHeight = (): void => {
    new ResizeObserver(() => { heightWatch.changed() }).observe(document.documentElement)
    heightWatch.changed()
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchHeight, { once: true })
  else watchHeight()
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
    /** How tall the panel would like to be, in pixels: the sheet gives it that much of the room the request's rows leave. Once a page asks, the browser stops measuring it. */
    setHeight: async (px: unknown): Promise<unknown> => {
      heightWatch.asked()
      return await ask({ type: 'height', px })
    },
    /** `orivon.secrets` for the Account: bytes sealed under a key of its own principal, which its host opens as well. Rejects with `{ code, message }`. */
    secrets: {
      available: async (): Promise<boolean> => await secretsCall('secrets.available', undefined) as boolean,
      encrypt: async (plaintext: unknown): Promise<Uint8Array> => {
        if (!(plaintext instanceof Uint8Array)) throw toOrivonError('invalid', { message: 'orivon: secrets.encrypt takes a Uint8Array' })
        return await secretsCall('secrets.encrypt', { plaintext }) as Uint8Array
      },
      decrypt: async (ciphertext: unknown): Promise<Uint8Array> => {
        if (!(ciphertext instanceof Uint8Array)) throw toOrivonError('invalid', { message: 'orivon: secrets.decrypt takes a Uint8Array' })
        return await secretsCall('secrets.decrypt', { ciphertext }) as Uint8Array
      }
    },
    /** Called when the confirmation is ending. Returns the unsubscribe. */
    onClose: (listener: unknown): (() => void) => {
      if (typeof listener !== 'function') return () => {}
      const keep = (): void => { (listener as () => void)() }
      closers.add(keep)
      return () => { closers.delete(keep) }
    }
  })
}

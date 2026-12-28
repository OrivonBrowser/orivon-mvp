// A sending tab that can leave, for the tests of what the broker does when the page that asked is gone. It is built as Electron's WebContents is for
// the broker's purposes: an emitter of the events that end a document (`did-navigate`, `render-process-gone`, `destroyed`) and of the one that does
// not (`did-navigate-in-page`), beside the fields `frameFor` gives any sender.
import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import type { ControlEvent, PortDeliveryFrame } from '../relay/port-transport.js'
import { DEFAULT_SESSION } from './ipc.test-helpers.js'

export class FakeTab extends EventEmitter {
  destroyed = false
  url = ''
  getURL (): string { return this.url }
  readonly session: unknown = DEFAULT_SESSION
  readonly reload = vi.fn()
  constructor (readonly mainFrame: PortDeliveryFrame) { super() }
  isDestroyed (): boolean { return this.destroyed }
}

export interface LeavingPage {
  /** What the control channel is handed for a request of this page. */
  readonly event: ControlEvent
  readonly tab: FakeTab
  /** The page commits another document: a link, a script's navigation or a reload. */
  readonly navigate: () => void
  /** A load of the main frame fails: `committed` puts the runtime's error page under its address, else the page stays. */
  readonly failLoad: (url: string, code: number, committed: boolean) => void
  /** A hash change or a `history.pushState`: the same document goes on. */
  readonly navigateInPage: () => void
  /** The page's process is killed or crashes while the tab stays. */
  readonly crash: () => void
  /** The tab is closed. */
  readonly close: () => void
}

export function leavingPage (origin: string): LeavingPage {
  const frame: PortDeliveryFrame = { url: `${origin}/index.html`, origin, postMessage: vi.fn() }
  const tab = new FakeTab(frame)
  tab.url = `${origin}/index.html`
  return {
    event: { senderFrame: frame, sender: tab },
    tab,
    navigate: () => { tab.emit('did-navigate', {}, `${origin}/index.html`, 200, 'OK') },
    failLoad: (url, code, committed) => {
      if (committed) tab.url = url
      tab.emit('did-fail-provisional-load', {}, code, '', url, true)
    },
    navigateInPage: () => { tab.emit('did-navigate-in-page', {}, `${origin}/index.html#next`, true) },
    crash: () => { tab.emit('render-process-gone', {}, { reason: 'killed', exitCode: 9 }) },
    close: () => { tab.destroyed = true; tab.emit('destroyed') }
  }
}

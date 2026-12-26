// Which tabs are being captured, by which extensions, into which page; and all that ending a capture puts back.
import type { WebContents } from 'electron'
import { extensionPolicy } from '../policy.js'
import type { MessageRouter } from '../types.js'

/** How long a stream id waits to be used before its capture ends. */
const UNUSED_MS = 10_000

interface Holder {
  readonly consumer: WebContents
  readonly release: NodeJS.Timeout
}

interface CapturedTab {
  readonly tab: WebContents
  /** Whether the tab was muted before the first capture of it. */
  readonly wasMuted: boolean
  readonly holders: Map<string, Holder>
  readonly detach: () => void
}

export const isWebAddress = (url: string): boolean => url.startsWith('http://') || url.startsWith('https://')

/** An event listener must never throw: it would end the browser. */
function quietly (run: () => void): void {
  try {
    run()
  } catch (error) {
    console.error('[extensions] tab capture:', error)
  }
}

export class Captures {
  readonly #router: MessageRouter
  /** By tab id, read once while the tab was alive: a destroyed one throws when asked. */
  readonly #tabs = new Map<number, CapturedTab>()
  /** The listeners of each page a stream goes to. */
  readonly #consumers = new Map<WebContents, () => void>()

  constructor (router: MessageRouter) {
    this.#router = router
  }

  holds (extensionId: string, tabId: number): boolean {
    return this.#tabs.get(tabId)?.holders.has(extensionId) === true
  }

  /** The ids of the live tabs the extension is capturing. */
  tabsOf (extensionId: string): number[] {
    return [...this.#tabs]
      .filter(([, captured]) => captured.holders.has(extensionId) && !captured.tab.isDestroyed())
      .map(([tabId]) => tabId)
  }

  start (extensionId: string, tabId: number, tab: WebContents, consumer: WebContents): void {
    const captured = this.#tabs.get(tabId) ?? this.#open(tabId, tab)
    this.#watch(consumer)
    const release = setTimeout(() => {
      let used = false
      quietly(() => { used = extensionPolicy().captureGrantUsed(extensionId, tabId) })
      if (!used) this.end(extensionId, tabId)
    }, UNUSED_MS)
    captured.holders.set(extensionId, { consumer, release })
    this.#tell(extensionId, tabId, 'active')
  }

  end (extensionId: string, tabId: number): void {
    const captured = this.#tabs.get(tabId)
    const holder = captured?.holders.get(extensionId)
    if (captured === undefined || holder === undefined) return
    clearTimeout(holder.release)
    captured.holders.delete(extensionId)
    this.#unwatch(holder.consumer)
    this.#tell(extensionId, tabId, 'stopped')
    if (captured.holders.size > 0) return
    this.#tabs.delete(tabId)
    quietly(() => {
      captured.detach()
      // A tab the person has unmuted in the meantime stays as they left it.
      if (!captured.tab.isDestroyed() && captured.tab.audioMuted) captured.tab.setAudioMuted(captured.wasMuted)
    })
    quietly(() => { extensionPolicy().captureChanged(captured.tab, false) })
  }

  endAllOf (extensionId: string): void {
    for (const tabId of [...this.#tabs.keys()]) this.end(extensionId, tabId)
  }

  #tell (extensionId: string, tabId: number, status: 'active' | 'stopped'): void {
    this.#router.send(extensionId, 'tabCapture.onStatusChanged', { tabId, status, fullscreen: false })
  }

  #endTab (tabId: number): void {
    for (const extensionId of [...this.#tabs.get(tabId)?.holders.keys() ?? []]) this.end(extensionId, tabId)
  }

  /** The first capture of a tab: muted, because the captured sound is a copy, and watched. */
  #open (tabId: number, tab: WebContents): CapturedTab {
    const wasMuted = tab.audioMuted
    const gone = (): void => { quietly(() => { this.#endTab(tabId) }) }
    const navigated = (): void => {
      quietly(() => {
        if (tab.isDestroyed() || !isWebAddress(tab.mainFrame.url)) this.#endTab(tabId)
      })
    }
    tab.setAudioMuted(true)
    tab.on('destroyed', gone)
    tab.on('did-navigate', navigated)
    const detach = (): void => {
      tab.removeListener('destroyed', gone)
      tab.removeListener('did-navigate', navigated)
    }
    const captured: CapturedTab = { tab, wasMuted, holders: new Map(), detach }
    this.#tabs.set(tabId, captured)
    quietly(() => { extensionPolicy().captureChanged(tab, true) })
    return captured
  }

  /** Ends the captures whose stream goes to `consumer` and that `which` picks. */
  #endInto (consumer: WebContents, which: (extensionId: string, tabId: number) => boolean): void {
    for (const [tabId, captured] of [...this.#tabs]) {
      for (const [extensionId, holder] of [...captured.holders]) {
        if (holder.consumer === consumer && which(extensionId, tabId)) this.end(extensionId, tabId)
      }
    }
  }

  #watch (consumer: WebContents): void {
    if (this.#consumers.has(consumer)) return
    const gone = (): void => { quietly(() => { this.#endInto(consumer, () => true) }) }
    // A stream ends with the document that opened it. A page may still be loading when its id is made, so an id not
    // yet used outlives a navigation.
    const navigated = (): void => {
      quietly(() => { this.#endInto(consumer, (extensionId, tabId) => extensionPolicy().captureGrantUsed(extensionId, tabId)) })
    }
    consumer.on('destroyed', gone)
    consumer.on('render-process-gone', gone)
    consumer.on('did-navigate', navigated)
    this.#consumers.set(consumer, () => {
      consumer.removeListener('destroyed', gone)
      consumer.removeListener('render-process-gone', gone)
      consumer.removeListener('did-navigate', navigated)
    })
  }

  /** Takes the listeners off once no capture goes to `consumer`. */
  #unwatch (consumer: WebContents): void {
    for (const captured of this.#tabs.values()) {
      for (const holder of captured.holders.values()) if (holder.consumer === consumer) return
    }
    const detach = this.#consumers.get(consumer)
    this.#consumers.delete(consumer)
    if (detach !== undefined) quietly(detach)
  }
}

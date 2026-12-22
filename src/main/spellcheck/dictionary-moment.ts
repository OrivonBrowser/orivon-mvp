// The two moments a dictionary is wanted: a person types in a page, or the first web page is whole and no tab has been
// loading for a while, so the fetch takes nothing from a page someone is waiting for.
import type { Input, WebContents } from 'electron'

/** How long every tab must have been still before the dictionary is fetched unasked. */
export const QUIET_MS = 10_000

const WEB_PAGE = /^(https?|ipfs|ipns|bzz|web3):/

export type WatchedTab = Pick<WebContents, 'on' | 'getURL'>

/** A key that writes a character, not a shortcut and not a move. */
function writes (input: Input): boolean {
  return input.type === 'keyDown' && input.key.length === 1 && !input.control && !input.meta
}

export class DictionaryMoment {
  private readonly loading = new Set<WatchedTab>()
  private timer: NodeJS.Timeout | undefined
  private reached = false
  private whole = false

  constructor (private readonly wanted: () => void, private readonly quietMs = QUIET_MS) {}

  /** Whether one of the two moments has come in this run. */
  get hasCome (): boolean { return this.reached }

  watch (tab: WatchedTab): void {
    let status = 0
    const rest = (): void => {
      this.loading.delete(tab)
      if (this.loading.size > 0) return
      clearTimeout(this.timer)
      if (this.whole && !this.reached) this.timer = setTimeout(() => { this.come() }, this.quietMs)
    }
    // The tab was claimed while it loaded, so it starts as loading.
    this.loading.add(tab)
    clearTimeout(this.timer)
    tab.on('did-start-loading', () => { this.loading.add(tab); clearTimeout(this.timer) })
    tab.on('did-navigate', (_event, _url, code) => { status = code })
    tab.on('did-finish-load', () => { if (status < 400 && WEB_PAGE.test(tab.getURL())) this.whole = true })
    tab.on('did-stop-loading', rest)
    tab.on('destroyed', rest)
    tab.on('before-input-event', (_event, input) => { if (writes(input)) this.come() })
  }

  private come (): void {
    clearTimeout(this.timer)
    this.reached = true
    this.wanted()
  }
}

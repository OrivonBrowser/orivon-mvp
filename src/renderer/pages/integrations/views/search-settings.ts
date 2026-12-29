// The four settings the Search page reads and writes (`search.mode`, `search.web3Engine`, `search.engine`, `search.customUrl`): read once
// from main, kept in step with every change main announces (made here, in Settings' Search section, or by the address bar's button), and
// written through the same `settings` request Settings' own rows send, so the three never disagree.
import type { OrivonInternal } from '../../shared/bridge.js'
import { SEARCH_KEYS } from '../search-model.js'
import type { SearchKey, SearchValues } from '../search-model.js'

interface GetReply {
  readonly values?: Readonly<Record<string, unknown>>
}

const isKey = (key: unknown): key is SearchKey => (SEARCH_KEYS as readonly unknown[]).includes(key)

export class SearchSettings {
  private readonly held = new Map<SearchKey, unknown>()
  private reading: Promise<void> | null = null
  private ready = false
  private stop: (() => void) | null = null

  /** `changed` runs when a value the page shows has changed, so the page draws it again. */
  constructor (private readonly bridge: OrivonInternal, private readonly changed: () => void) {}

  get loaded (): boolean {
    return this.ready
  }

  /** What main holds now, once `load` has finished. */
  values (): SearchValues {
    return { mode: this.held.get('search.mode'), web3Engine: this.held.get('search.web3Engine'), engine: this.held.get('search.engine'), customUrl: this.held.get('search.customUrl') }
  }

  /** Reads the settings once and starts following them; a read that failed is tried again by the next call. */
  async load (): Promise<void> {
    this.reading ??= this.read().catch((error: unknown) => { this.reading = null; throw error })
    await this.reading
  }

  /** True when main took the value. The page shows what main holds, so a value it refused goes back by the draw the caller asks for. */
  async set (key: SearchKey, value: string): Promise<boolean> {
    const reply = await this.bridge.request('settings', { type: 'set', key, value }) as { readonly ok?: unknown } | undefined
    if (reply?.ok !== true) return false
    this.take(key, value)
    return true
  }

  /** Stops following the settings. */
  end (): void {
    this.stop?.()
    this.stop = null
    this.reading = null
    this.ready = false
  }

  private take (key: SearchKey, value: unknown): void {
    if (this.held.has(key) && this.held.get(key) === value) return
    this.held.set(key, value)
    this.changed()
  }

  private async read (): Promise<void> {
    const reply = await this.bridge.request('settings', { type: 'get' }) as GetReply | undefined
    if (reply?.values === undefined) throw new Error('settings sent no values')
    for (const key of SEARCH_KEYS) if (key in reply.values) this.held.set(key, reply.values[key])
    this.stop = this.bridge.onEvent((topic, payload) => {
      if (topic !== 'settings.changed') return
      const change = payload as { key?: unknown, value?: unknown } | null
      if (isKey(change?.key)) this.take(change.key, change.value)
    })
    this.ready = true
    this.changed()
  }
}

// 'Loading': where a name's content loads from, and in what order, drawn by the table in ../../shared/load-order-view.ts.
// The table reads and writes the load order through the settings, so this view gives it the settings it needs
// (`LoadingSettings`) and follows what main announces, since the same setting is changed from the toolbar's Available networks too.
import { internalBridge } from '../../shared/bridge.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { h, replaceChildren } from '../../shared/dom.js'
import { renderLoadOrder } from '../../shared/load-order-view.js'
import type { LoadOrderSettings } from '../../shared/load-order-view.js'
import type { PageView } from '../types.js'

/** The settings the table shows: the order, and the two switches its notes depend on. */
const KEYS: readonly string[] = ['web3.loadOrder', 'web3.swarmNode', 'web3.ipfsLookupService']

const BLURB = "Load sites from, in this order. Orivon tries these sources in order and loads a site from the first that has it. A name can carry several records: its owner's default (contenthash) and content.ipfs, content.bzz, content.https or content.http. Each row is one kind of record through one source. Ask: Orivon uses that row only after you say yes on the page, for that one load. A change applies to the next page you open."

interface GetReply {
  readonly values?: Readonly<Record<string, unknown>>
}

/** The settings the table reads and writes, kept in step with main: read once, then changed by this page and by what main announces. */
export class LoadingSettings implements LoadOrderSettings {
  private readonly values = new Map<string, unknown>()
  private reading: Promise<void> | null = null
  private ready = false

  /** `changed` runs when a value the table shows has changed, so the page draws it again. */
  constructor (private readonly bridge: OrivonInternal, private readonly changed: () => void) {}

  get loaded (): boolean {
    return this.ready
  }

  /** Reads the settings once and starts following them. */
  async load (): Promise<void> {
    this.reading ??= this.read().catch((error: unknown) => { this.reading = null; throw error })
    await this.reading
  }

  value (key: string): unknown {
    return this.values.get(key)
  }

  /** Returns why main refused, or null when it took the value. */
  async set (key: string, value: unknown): Promise<string | null> {
    if (!KEYS.includes(key)) return 'That value is not allowed.'
    const outcome = await this.bridge.request('settings', { type: 'set', key, value }) as { ok?: unknown } | undefined
    if (outcome?.ok !== true) return 'That value is not allowed.'
    this.values.set(key, value)
    this.changed()
    return null
  }

  private async read (): Promise<void> {
    const reply = await this.bridge.request('settings', { type: 'get' }) as GetReply | undefined
    if (reply?.values === undefined) throw new Error('settings sent no values')
    for (const key of KEYS) if (key in reply.values) this.values.set(key, reply.values[key])
    this.bridge.onEvent((topic, payload) => {
      if (topic !== 'settings.changed') return
      const change = payload as { key?: unknown, value?: unknown } | null
      if (typeof change?.key !== 'string' || !KEYS.includes(change.key)) return
      this.values.set(change.key, change.value)
      this.changed()
    })
    this.ready = true
    this.changed()
  }
}

let settings: LoadingSettings | null = null

export const loadingView: PageView = {
  render: (root, _place, ctx) => {
    settings ??= new LoadingSettings(internalBridge(), () => { ctx.refresh() })
    // A read that fails leaves the table out, which is what the page shows until it has the settings.
    void settings.load().catch(() => {})
    const focused = root.contains(document.activeElement) ? document.activeElement as HTMLElement : null
    replaceChildren(root,
      h('h2', { className: 'type-title', textContent: 'Loading' }),
      h('p', { className: 'type-blurb', textContent: BLURB }),
      settings.loaded ? renderLoadOrder(settings, ctx.holdRedraws) : null)
    // The table is one element kept across redraws, and putting it back drops the keyboard from the control that had it.
    if (focused !== null && document.activeElement !== focused && root.contains(focused)) focused.focus({ preventScroll: true })
  }
}

// 'Loading': where a name's content loads from, and in what order, drawn by the table in ../../shared/load-order-view.ts.
// The table is the registry's data-gathering rows, so this view gives it those rows (the page's snapshot) and sends every change
// to the registry through the integrations domain. Two settings its notes depend on (`LoadingSettings`) are followed from main,
// since they are changed from Settings and from the toolbar's Available networks too.
import { listIndexFor, loadSlotsOf, loadTableOf } from '../../../../protocols/resolution/load-order.js'
import type { LoadMode, LoadRow } from '../../../../protocols/resolution/load-order.js'
import { internalBridge } from '../../shared/bridge.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { h, replaceChildren } from '../../shared/dom.js'
import { loadOrderRowsOf, renderLoadOrder } from '../../shared/load-order-view.js'
import type { LoadOrderState } from '../../shared/load-order-view.js'
import { loadSources, refusalWords } from '../model.js'
import type { IntegrationRow, PageContext, Reply } from '../types.js'
import type { PageView } from '../types.js'
import { command } from './command.js'

/** The settings the table's notes depend on: the Swarm node's switch and the lookup service's. */
const KEYS: readonly string[] = ['web3.swarmNode', 'web3.ipfsLookupService']

const BLURB = "Load sites from, in this order. Orivon tries these sources in order and loads a site from the first that has it. A name can carry several records: its owner's default (contenthash) and content.ipfs, content.bzz, content.https or content.http. Each row is one kind of record through one source. Ask: Orivon uses that row only after you say yes on the page, for that one load. A change applies to the next page you open."

interface GetReply {
  readonly values?: Readonly<Record<string, unknown>>
}

/** The settings the notes read, kept in step with main: read once, then changed by what main announces. */
export class LoadingSettings {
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

/** One request to the registry; the page reads it again and the refusal, if there is one, is said above the table and returned. */
async function ask (ctx: PageContext, type: string, body: object): Promise<string | null> {
  const reply = await ctx.request<Reply | undefined>(type, body) ?? { ok: false as const, reason: 'invalid-request' }
  const refusal = reply.ok ? null : refusalWords(reply.reason, reply.detail)
  ctx.say(refusal)
  ctx.refresh()
  return refusal
}

const NOT_THERE = 'That integration is no longer here.'

/** What the table reads and changes: the registry's rows as the page holds them, and the integrations domain. */
export function registryTable (ctx: PageContext, settings: Pick<LoadingSettings, 'value'>): LoadOrderState {
  const sourceOf = (id: string): IntegrationRow | undefined => loadTableOf(ctx.snapshot.rows).find((each) => each.row.id === id)?.source
  return {
    rows: () => loadOrderRowsOf(loadSources(ctx.snapshot)),
    value: (key) => settings.value(key),
    setMode: async (id: string, mode: LoadMode) => {
      const source = sourceOf(id)
      return source === undefined ? NOT_THERE : await ask(ctx, 'setState', { id: source.id, key: source.key, state: mode })
    },
    // The place counts the rows as the table draws them; the registry's list also holds the places of record types a source gathers now, which are not drawn.
    move: async (id: string, toIndex: number) => {
      const sources = loadSources(ctx.snapshot)
      const source = loadSlotsOf(sources).find((each) => each.row.id === id)?.source
      return source === undefined ? NOT_THERE : await ask(ctx, 'moveInList', { id: source.id, key: source.key, toIndex: listIndexFor(sources, source, toIndex) })
    },
    arrange: async (rows: readonly LoadRow[]) => await ask(ctx, 'arrangeLoading', { rows }),
    // The sheet opens in this tab and the table redraws when a source it adds arrives, so nothing waits here.
    ...(ctx.canFindSource ? { findSource: (recordType: string) => { command(ctx, 'findSource', { recordType }) } } : {})
  }
}

let settings: LoadingSettings | null = null

export const loadingView: PageView = {
  render: (root, _place, ctx) => {
    settings ??= new LoadingSettings(internalBridge(), () => { ctx.refresh() })
    // A read that fails leaves the notes as the table draws them before it has the settings.
    void settings.load().catch(() => {})
    const focused = root.contains(document.activeElement) ? document.activeElement as HTMLElement : null
    replaceChildren(root,
      h('h2', { className: 'type-title', textContent: 'Loading' }),
      h('p', { className: 'type-blurb', textContent: BLURB }),
      renderLoadOrder(registryTable(ctx, settings), ctx.holdRedraws))
    // The table is one element kept across redraws, and putting it back drops the keyboard from the control that had it.
    if (focused !== null && document.activeElement !== focused && root.contains(focused)) focused.focus({ preventScroll: true })
  }
}

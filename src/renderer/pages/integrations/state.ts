// What the page knows that outlives a view: whether this is a private window, which controls this build has, and the
// registry as main last sent it. A change main announces makes the page fetch it again; nothing here touches the DOM.
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { keepServed, withIcons } from './model.js'
import type { ServedLists } from './model.js'
import { PackagesFeed } from './packages-feed.js'
import type { Snapshot } from './types.js'

interface ContextReply {
  readonly isPrivate: boolean
  readonly canAddFromSite: boolean
  readonly canFindOne: boolean
  readonly canFindSource: boolean
  readonly canReportProblem: boolean
}

const EMPTY: Snapshot = { rows: [], groups: [], gaps: [] }

/** The registry as main lists it, or undefined for a reply that is not a list. */
export async function readList (bridge: OrivonInternal): Promise<Snapshot | undefined> {
  const list = await bridge.request('integrations', { type: 'list' }) as Snapshot | undefined
  return list !== undefined && Array.isArray(list.rows) && Array.isArray(list.groups) && Array.isArray(list.gaps) ? list : undefined
}

export class PageState {
  isPrivate = false
  canAddFromSite = false
  canFindOne = false
  canFindSource = false
  canReportProblem = false
  snapshot: Snapshot = EMPTY
  /** The packages the index draws; read while the index is on show, and again after each change of the registry. */
  readonly packages = new PackagesFeed(async (type, body) => await this.request(type, body))
  /** The registry as the last read left it, before `snapshot` was made from it. */
  private fetched: Snapshot = EMPTY
  /** The rows each group has listed as serving it since the page was last drawn from scratch (`keepServed`). */
  private listed: ServedLists = new Map()
  private readonly listeners = new Set<() => void>()
  private stopEvents: (() => void) | undefined

  constructor (readonly bridge: OrivonInternal = internalBridge()) {}

  async load (): Promise<void> {
    const context = await this.bridge.request('integrations', { type: 'context' }) as ContextReply | undefined
    this.isPrivate = context?.isPrivate === true
    this.canAddFromSite = context?.canAddFromSite === true
    this.canFindOne = context?.canFindOne === true
    this.canFindSource = context?.canFindSource === true
    this.canReportProblem = context?.canReportProblem === true
    // Listened to before the first read, so a change made while it is answered is not missed.
    this.stopEvents = this.bridge.onEvent((topic) => { if (topic === 'integrations.changed') this.notify() })
    await this.fetch()
  }

  /** Stops listening to main and forgets the views that listened. */
  dispose (): void {
    this.stopEvents?.()
    this.stopEvents = undefined
    this.listeners.clear()
  }

  /** Reads the registry again. A reply that is not a list leaves what the page holds. */
  async fetch (): Promise<void> {
    const list = await readList(this.bridge)
    if (list !== undefined) this.take(withIcons(list))
    this.packages.invalidate()
  }

  /** The page is drawn from scratch: a row that stopped serving a group is no longer listed there from the next draw on. */
  forgetServed (): void {
    this.listed = new Map()
    this.take(this.fetched)
  }

  private take (fetched: Snapshot): void {
    this.fetched = fetched
    const kept = keepServed(fetched, this.listed)
    this.snapshot = kept.snapshot
    this.listed = kept.listed
  }

  async request<T> (type: string, body: object = {}): Promise<T> {
    return await this.bridge.request('integrations', { ...body, type }) as T
  }

  /** Takes the person to another of the browser's pages. A call that fails leaves the page where it is. */
  async openPage (page: string, path: string): Promise<void> {
    try {
      await this.bridge.request('pages', { type: 'open', page, path })
    } catch {
      // The page stays where it is.
    }
  }

  /** Called when main says the registry changed. Returns the removal. */
  onChange (listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify (): void {
    for (const listener of this.listeners) listener()
  }
}

// What the page knows that outlives a view: whether this is a private window, which controls this build has, and the
// registry as main last sent it. A change main announces makes the page fetch it again; nothing here touches the DOM.
import { internalBridge } from '../shared/bridge.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { withIcons } from './model.js'
import type { Snapshot } from './types.js'

interface ContextReply {
  readonly isPrivate: boolean
  readonly canAddFromSite: boolean
  readonly canFindOne: boolean
  readonly canFindSource: boolean
  readonly canReportProblem: boolean
}

const EMPTY: Snapshot = { rows: [], groups: [], gaps: [] }

export class PageState {
  isPrivate = false
  canAddFromSite = false
  canFindOne = false
  canFindSource = false
  canReportProblem = false
  snapshot: Snapshot = EMPTY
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
    await this.fetch()
    this.stopEvents = this.bridge.onEvent((topic) => { if (topic === 'integrations.changed') this.notify() })
  }

  /** Stops listening to main and forgets the views that listened. */
  dispose (): void {
    this.stopEvents?.()
    this.stopEvents = undefined
    this.listeners.clear()
  }

  /** Reads the registry again. A reply that is not a list leaves what the page holds. */
  async fetch (): Promise<void> {
    const list = await this.bridge.request('integrations', { type: 'list' }) as Snapshot | undefined
    if (list !== undefined && Array.isArray(list.rows) && Array.isArray(list.groups) && Array.isArray(list.gaps)) this.snapshot = withIcons(list)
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

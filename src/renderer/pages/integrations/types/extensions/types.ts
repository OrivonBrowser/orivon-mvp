// What a view, a details section and a card badge are, and what the page hands them.
import type { IntegrationMark } from '../../../../../trust/integration-mark.js'
import type { DetailsPayload, ExtensionRow } from './state.js'

export interface PageContext {
  /** One request to the extensions domain in main, `type` first. */
  request: <T>(type: string, body?: object) => Promise<T>
  /** A path of this UI, such as `pathFor('details', id)`. */
  navigate: (path: string) => void
  /** Another section of Settings shows `rest`, in place. */
  showSection: (section: string, rest?: string) => void
  /** The address now: path, query and hash, as a link to it would read. */
  address: () => string
  /** Draws the view again with fresh data, keeping what it shows until the data arrives. */
  refresh: () => void
  developerMode: boolean
  isPrivate: boolean
  /** Turns on the built-in row that stands for an extension the build ships, as the row's own switch does on the Integrations page. */
  turnOnBuiltIn: (id: string, key: string) => void
  /** Why Orivon turned that row off, when it did. */
  turnedOff: (id: string, key: string) => string | undefined
  /** What the Web3 Score providers say of the integration whose registry row is `id`, as the mark its card wears; undefined when the row has none. */
  markOf: (id: string) => IntegrationMark | undefined
}

export interface ExtensionView {
  /** Fills `root`; called again on the same `root` for a refresh. */
  render: (root: HTMLElement, ctx: PageContext) => void
  /** Called when the page moves to another view. */
  leave?: () => void
}

export interface DetailSection {
  id: string
  title: string
  /** Sections run top to bottom by this number; the first is 10. */
  order: number
  /** Null leaves the section out. */
  render: (details: DetailsPayload, ctx: PageContext) => HTMLElement | null
}

export interface CardBadge {
  /** Null leaves the badge out. */
  render: (row: ExtensionRow, ctx: PageContext) => HTMLElement | null
}

// What the views of the wallet page share: the account rows main sends, what a view may do through the page, and the
// shape of a view and of a sidebar line.
import type { Place } from './router.js'

/** What main sends of one account: never a seal and never a word. */
export interface AccountRow {
  readonly id: string
  readonly kind: 'phrase' | 'vault'
  readonly name: string
  readonly type: string
  readonly createdAt: number
  readonly backedUp: boolean
  readonly locked: boolean
  /** False for an account that lasts until Orivon closes. */
  readonly persisted: boolean
}

export interface PageContext {
  readonly isPrivate: boolean
  /** False in a private window whose Allow in private windows switch is off for the built-in Account. */
  readonly available: boolean
  readonly keyring: boolean
  readonly accounts: readonly AccountRow[]
  request: <T>(type: string, body?: object) => Promise<T>
  /** Takes the person to another of the browser's pages, through main. */
  openPage: (page: string, path: string) => void
  navigate: (path: string) => void
  repaint: () => void
  /** A line under the title for what went wrong; null clears it. */
  say: (words: string | null) => void
  announce: (words: string) => void
}

export interface WalletView {
  render: (content: HTMLElement, place: Place, ctx: PageContext) => void
  /** Called when the page leaves this view, to drop what it showed. */
  leave?: (ctx: PageContext) => void
}

export interface SidebarItem {
  readonly id: string
  readonly label: string
  readonly place: Place
  /** The views this line stays marked for. */
  readonly views: readonly Place['view'][]
}

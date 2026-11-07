// What the views of the wallet page share: the account rows main sends, what a view may do through the page, and the
// shape of a view and of a sidebar line.
import type { AddressRow, CryptoPanel } from '../../../main/wallet/address-table.js'
import type { ConnectionRow } from '../../../main/wallet/connection-rows.js'
import type { UnreadReading } from '../../../main/wallet/connections.js'
import type { LogRow } from '../../../main/wallet/log-rows.js'
import type { AccountRow } from '../../../main/wallet/wallet-domain.js'
import type { Place } from './router.js'

/** What main sends of one account: never a seal and never a word. */
export type { AccountRow }
/** What main sends of the addresses sites are given. */
export type { AddressRow, ConnectionRow, CryptoPanel, LogRow, UnreadReading }

export interface PageContext {
  readonly isPrivate: boolean
  /** False in a private window whose Allow in private windows switch is off for the built-in Account. */
  readonly available: boolean
  readonly keyring: boolean
  readonly accounts: readonly AccountRow[]
  /** How many saved accounts the file keeps that this version does not use. */
  readonly unreadable: number
  /** Set while the file that holds the accounts is left as it is: why, and the copy kept beside it. */
  readonly blocked: { readonly cause: 'form' | 'read', readonly copy?: string } | undefined
  /** The files of saved accounts that were set aside, by name. */
  readonly asides: readonly string[]
  /** How many Accounts that are no longer installed have their saved keys kept for now. */
  readonly sparedKeys: number
  /** Set while the file of the keys saved for installed Accounts is left as it is: why, and the copy kept beside it. */
  readonly keysBlocked: { readonly cause: 'form' | 'read', readonly copy?: string } | undefined
  /** The files of saved Account keys that were set aside, by name. */
  readonly keyAsides: readonly string[]
  /** Counts what main announced changed under the page: a view that fetched at an earlier count fetches again. */
  readonly version: number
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

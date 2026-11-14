// The one place a feature plugs into the wallet page: a line in the sidebar and a view for each place. A later view adds its
// place to router.ts, a line to SIDEBAR and a line to WALLET_VIEWS; nothing else changes.
import type { Place } from './router.js'
import type { SidebarItem, WalletView } from './types.js'
import { accountDetailView } from './views/account-detail.js'
import { accountsView } from './views/accounts.js'
import { activityView } from './views/activity.js'
import { addressesView } from './views/addresses.js'
import { connectionsView } from './views/connections.js'
import { importView } from './views/import.js'
import { sendView } from './views/send.js'

/** One per line, top to bottom. */
export const SIDEBAR: readonly SidebarItem[] = [
  { id: 'accounts', label: 'Accounts', place: { view: 'accounts' }, views: ['accounts', 'account', 'import'] },
  { id: 'send', label: 'Send', place: { view: 'send' }, views: ['send'] },
  { id: 'addresses', label: 'Addresses', place: { view: 'addresses' }, views: ['addresses'] },
  { id: 'connections', label: 'Connections', place: { view: 'connections' }, views: ['connections'] },
  { id: 'activity', label: 'Activity', place: { view: 'activity' }, views: ['activity'] }
]

/** The view that draws each place. */
export const WALLET_VIEWS: Readonly<Record<Place['view'], WalletView>> = {
  accounts: accountsView,
  account: accountDetailView,
  import: importView,
  send: sendView,
  addresses: addressesView,
  connections: connectionsView,
  activity: activityView
}

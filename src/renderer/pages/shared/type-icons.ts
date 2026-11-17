// The glyph of each integration type: the Integrations page's index, and any surface that names a type beside what it is, draw the same one.
import type { IntegrationType } from '../../../contracts/index.js'
import { agentIcon, bookOpenIcon, puzzleIcon, searchGlassIcon, tunnelIcon } from './icons.js'
import { atSignIcon, badgeCheckIcon, bookUserIcon, coinsIcon, creditCardIcon, keyRoundIcon, layoutDashboardIcon, libraryIcon, linkIcon, listOrderedIcon, networkTreeIcon, protocolIcon, shieldTickIcon } from './integration-icons.js'

/** An exhaustive record: a type added to the contracts without a glyph here fails `npm run typecheck`. Data gathering has no page of its own; the glyph is the load order's. */
export const TYPE_ICONS: Readonly<Record<IntegrationType, () => SVGSVGElement>> = {
  account: keyRoundIcon,
  'address-list': bookUserIcon,
  'ai-agent': agentIcon,
  catalogue: bookOpenIcon,
  crypto: coinsIcon,
  dashboard: layoutDashboardIcon,
  'data-gathering': listOrderedIcon,
  extension: puzzleIcon,
  library: libraryIcon,
  'link-scheme': linkIcon,
  'name-resolution': atSignIcon,
  'network-node': networkTreeIcon,
  payment: creditCardIcon,
  protocol: protocolIcon,
  search: searchGlassIcon,
  standard: badgeCheckIcon,
  tunnel: tunnelIcon,
  'web3-score': shieldTickIcon
}

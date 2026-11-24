// The one place a feature plugs into the Integrations page: a row in the index, a view for a type that needs more
// than the generic list, a section on an integration's page, a view for the places that are not a type's list. Add a
// line to the list that fits, in order; no other file changes.
import { AGENT_BLURB } from './agent-words.js'
import { activityIcon, agentIcon, bookOpenIcon, folderIcon, puzzleIcon, searchGlassIcon, tunnelIcon } from '../shared/icons.js'
import { atSignIcon, badgeCheckIcon, bookUserIcon, coinsIcon, cpuIcon, creditCardIcon, keyRoundIcon, layoutDashboardIcon, libraryIcon, linkIcon, listOrderedIcon, networkTreeIcon, protocolIcon, shieldTickIcon } from '../shared/integration-icons.js'
import { LIBRARIES_BLURB } from './library-words.js'
import { schemeCount } from './link-schemes-model.js'
import { UNPACKED_LABEL } from './unpacked-words.js'
import { countOf, needsAttention } from './model.js'
import type { Place } from './router.js'
import type { EntrySection, IntegrationType, PageView, IndexItem, TypeInfo, TypeView } from './types.js'
import { entryView } from './views/entry.js'
import { healthView } from './views/health.js'
import { indexView } from './views/index-view.js'
import { loadingView } from './views/loading.js'
import { nodesView } from './views/nodes.js'
import { modelsView } from './views/models.js'
import { packageInfoView } from './views/package-info.js'
import { packagesView } from './views/packages.js'
import { unpackedView } from './views/unpacked.js'
import { aboutSection } from './views/sections/about.js'
import { actionsSection } from './views/sections/actions.js'
import { budgetsSection } from './views/sections/budgets.js'
import { chosenSection } from './views/sections/chosen.js'
import { grantsSection } from './views/sections/grants.js'
import { healthSection } from './views/sections/health.js'
import { privateWindowsSection } from './views/sections/private-windows.js'
import { providesSection } from './views/sections/provides.js'
import { updatesSection } from './views/sections/updates.js'
import { usedBySection } from './views/sections/used-by.js'
import { usesSection } from './views/sections/uses.js'
import { accountsView } from './views/accounts.js'
import { aiAgentView } from './views/ai-agent.js'
import { addressListsView } from './views/address-lists.js'
import { cryptoView } from './views/crypto.js'
import { dashboardView } from './views/dashboard.js'
import { librariesView } from './views/libraries.js'
import { linkSchemesView } from './views/link-schemes.js'
import { scoresView } from './views/scores-header.js'
import { standardsView } from './views/standards.js'
import { searchView } from './views/search.js'
import { runnerSection } from './views/sections/runner.js'
import { setupSection } from './views/sections/setup.js'
import { typeListView } from './views/type-list.js'
import { extensionsView } from './types/extensions/view.js'
import { paymentsView } from './views/payments.js'

export type { EntrySection, PageContext, PageView, IndexItem, TypeInfo, TypeView } from './types.js'

/** The types the page lists, in the index's order. A type left out is hidden: its rows are not drawn and its address shows the index. */
export const TYPES: readonly TypeInfo[] = [
  { type: 'network-node', label: 'Nodes', blurb: 'Nodes reach blockchains, storage networks and price feeds for your sites. They are listed by what they do. The first one that answers is used.' },
  { type: 'name-resolution', label: 'Name resolution', blurb: 'Name resolvers turn names such as vitalik.eth into the records that say where a site is. The first one that answers is used. Orivon, the built-in engine, takes whatever no resolver above it answers: it looks the name up on the internet\'s DNS, or, when the site goes through your proxy or a tunnel, lets that proxy or tunnel look it up.' },
  { type: 'web3-score', label: 'Scores', blurb: 'Web3 Score providers judge sites. Their verdicts are the shields you see beside an address.' },
  { type: 'tunnel', label: 'Tunnel', blurb: 'A tunnel carries a site only once you send the site through it, with the tunnel button in the address bar. The default tunnel is the one that carries everything with no choice of its own, but only while all of Orivon\'s traffic goes through a tunnel (Settings > Tunnels). Make default here sets it, as the Default tunnel choice in Settings > Tunnels does.' },
  { type: 'catalogue', label: 'Catalogue', blurb: 'Catalogues suggest sites and apps to open. Every one that is on is read.' },
  { type: 'search', label: 'Search', blurb: 'What you type in the address bar that is not an address is searched on the Web3 (sites on IPFS with ENS names) or on the Web2 (ordinary search engines). Each has its own engine.' },
  { type: 'dashboard', label: 'Dashboard', blurb: 'The dashboard is the page a new tab opens. One is shown at a time.' },
  { type: 'link-scheme', label: 'Link schemes', blurb: 'Links such as mailto: and magnet: open in the one you choose here, or the browser asks each time.' },
  { type: 'protocol', label: 'Protocols', blurb: 'Protocols open the addresses of a scheme, such as web3://, and serve its pages. One opens each scheme.' },
  { type: 'ai-agent', label: 'AI agent', blurb: AGENT_BLURB },
  { type: 'payment', label: 'Payments', blurb: 'Facilitators find the ways to pay a site. Their order is your priority, and your rules decide which routes are allowed.' },
  { type: 'standard', label: 'Standards', blurb: 'Standards define the codes sites use to ask for things, such as ETH_NET_0_1. Every one that is on can be asked for.' },
  { type: 'account', label: 'Accounts', blurb: 'Accounts hold your keys and sign what you confirm.' },
  { type: 'crypto', label: 'Crypto', blurb: 'One integration answers each coin\'s rules. The others stay idle.' },
  { type: 'address-list', label: 'Address lists', blurb: 'Which addresses sites see for each coin.' },
  { type: 'extension', label: 'Extensions', blurb: 'Extensions add features to the pages you visit. Every one that is on runs.' },
  { type: 'library', label: 'Libraries', blurb: LIBRARIES_BLURB }
]

const typeLine = (type: IntegrationType, icon: IndexItem['icon']): IndexItem => {
  const info = TYPES.find((each) => each.type === type) as TypeInfo
  return { id: type, label: info.label, place: { view: 'type', type }, icon, count: (snapshot) => countOf(snapshot, type) }
}

/** One per row of the index, top to bottom; 'separator' ends a group. */
export const INDEX: ReadonlyArray<IndexItem | 'separator'> = [
  typeLine('network-node', networkTreeIcon),
  typeLine('name-resolution', atSignIcon),
  { id: 'loading', label: 'Loading', place: { view: 'loading' }, icon: listOrderedIcon },
  typeLine('web3-score', shieldTickIcon),
  typeLine('tunnel', tunnelIcon),
  typeLine('catalogue', bookOpenIcon),
  typeLine('search', searchGlassIcon),
  typeLine('dashboard', layoutDashboardIcon),
  // What a person chooses for is a scheme, and each has several built-in rows, so the line counts schemes.
  { ...typeLine('link-scheme', linkIcon), count: schemeCount },
  typeLine('protocol', protocolIcon),
  typeLine('ai-agent', agentIcon),
  { id: 'models', label: 'Models', place: { view: 'models' }, icon: cpuIcon },
  typeLine('payment', creditCardIcon),
  typeLine('standard', badgeCheckIcon),
  typeLine('account', keyRoundIcon),
  typeLine('crypto', coinsIcon),
  typeLine('address-list', bookUserIcon),
  typeLine('extension', puzzleIcon),
  // Its rows are the copies the store holds, not the registry's, so the line carries no count.
  { id: 'library', label: 'Libraries', place: { view: 'type', type: 'library' }, icon: libraryIcon },
  // Always listed: the view is where the switch that turns the feature on lives. Its count is the folders loaded, shown only while the switch is on.
  { id: 'unpacked', label: UNPACKED_LABEL, place: { view: 'unpacked' }, icon: folderIcon, count: (snapshot) => snapshot.unpacked?.on === true ? snapshot.unpacked.count : null },
  'separator',
  { id: 'health', label: 'Health', place: { view: 'health' }, icon: activityIcon, attention: needsAttention }
]

/** A type that needs more than the generic list gets its own view here, one line each. */
export const TYPE_VIEWS: Readonly<Partial<Record<IntegrationType, TypeView>>> = {
  'network-node': nodesView,
  'web3-score': scoresView,
  library: librariesView(),
  payment: paymentsView(),
  dashboard: dashboardView,
  'link-scheme': linkSchemesView,
  'ai-agent': aiAgentView,
  search: searchView,
  extension: extensionsView,
  standard: standardsView(),
  account: accountsView,
  crypto: cryptoView,
  'address-list': addressListsView
}

/** One per line; shown sorted by `order`. */
export const ENTRY_SECTIONS: readonly EntrySection[] = [
  aboutSection,
  providesSection,
  healthSection,
  grantsSection,
  usesSection,
  chosenSection,
  budgetsSection,
  usedBySection,
  updatesSection,
  privateWindowsSection,
  actionsSection,
  runnerSection,
  setupSection
]

const sortedSections = [...ENTRY_SECTIONS].sort((a, b) => a.order - b.order)

type OtherView = Exclude<Place['view'], 'type'>

/** The views that are not a type's list. */
export const PAGE_VIEWS: Readonly<Record<OtherView, PageView>> = {
  index: indexView(INDEX),
  entry: entryView(sortedSections, INDEX),
  packages: packagesView(INDEX),
  package: packageInfoView(INDEX),
  health: healthView,
  loading: loadingView,
  models: modelsView,
  unpacked: unpackedView
}

/** What a type is called and says, or undefined for one the page hides. */
export function infoFor (type: IntegrationType): TypeInfo | undefined {
  return TYPES.find((each) => each.type === type)
}

export function viewFor (type: IntegrationType): TypeView {
  return TYPE_VIEWS[type] ?? typeListView
}

// The Integrations section is a body (../../integrations/main.ts) that draws its own heading and views. Its rows are not
// listed on the page: each is a place of the body, so a search for 'nodes' or 'loading' finds it and opens it.
import { watchAttention } from '../../integrations/attention.js'
import { mountIntegrations, SUBTITLE } from '../../integrations/main.js'
import { MODELS_BLURB } from '../../integrations/model-words.js'
import { watchPackages } from '../../integrations/packages-watch.js'
import { INDEX, TYPES } from '../../integrations/registry.js'
import { restFor } from '../../integrations/router.js'
import type { IndexItem, PackageCard } from '../../integrations/types.js'
import { UNPACKED_BLURB } from '../../integrations/unpacked-words.js'
import type { Row, Section } from '../model.js'
import type { SettingsState } from '../state.js'
import { ALL_PACKAGES_ROW, packageRow } from './integration-packages.js'

/** The Loading place's line: the record types the person's order tries first, then the rest in general. */
export const loadingWords = (records: readonly string[]): string => records.length === 0 ? 'Load sites from the sources Orivon tries, in your order.' : `Load sites from, in this order: ${records.slice(0, 3).join(', ')} and the other sources Orivon tries.`

/** What the index's rows that are not a type say of themselves. */
const OTHER_WORDS: Readonly<Record<string, string>> = {
  loading: loadingWords([]),
  models: MODELS_BLURB,
  unpacked: UNPACKED_BLURB,
  health: 'What is not working, and what you can do about it.'
}

/** Words a person might search for that a place's label and line do not use. The names of the rows the profile holds are added to these (`namesOf`). */
const KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  'network-node': ['nodes', 'node', 'network nodes', 'price', 'chain', 'blockchain', 'rpc'],
  'name-resolution': ['names', 'name', 'resolvers', 'resolver', 'dns'],
  loading: ['load order', 'sources', 'source', 'https', 'gateways', 'priority', 'contenthash'],
  'web3-score': ['scores', 'score', 'providers', 'provider', 'shields', 'trust', 'levels', 'mix'],
  tunnel: ['tunnel', 'vpn', 'proxy', 'tor', 'privacy'],
  catalogue: ['catalogues', 'explore', 'suggestions'],
  search: ['search engine', 'engines', 'address bar'],
  dashboard: ['new tab', 'home', 'widgets'],
  'link-scheme': ['links', 'link handlers', 'handlers'],
  protocol: ['protocols', 'address schemes', 'schemes', 'web3', 'addresses'],
  'ai-agent': ['ai', 'agent', 'assistant', 'llm', 'chat', 'intent', 'side panel', 'stop', 'switch'],
  models: ['model', 'llm', 'api key', 'claude', 'chatgpt', 'ollama', 'server', 'plan', 'tokens'],
  payment: ['payments', 'pay', 'facilitators', 'rules', 'fee'],
  standard: ['standards', 'codes'],
  account: ['accounts', 'keys', 'wallet', 'sign'],
  crypto: ['coins'],
  'address-list': ['addresses', 'coins', 'derivation'],
  extension: ['extensions', 'chrome', 'addons', 'plugins', 'puzzle', 'crx', 'shortcuts'],
  library: ['libraries', 'shared copies', 'storage'],
  unpacked: ['unpacked', 'folder', 'developer', 'sdk', 'local', 'test', 'load', 'reload'],
  health: ['problems', 'failing', 'report', 'not working']
}

/** The words the profile adds to a place: the names of its rows of that type, the codes of the standards, the sources of the load order. A place with no type of its own (health, unpacked) adds none. */
function namesOf (id: string, state: SettingsState): readonly string[] {
  const { words } = state.profile
  if (id === 'loading') return [...words.loading.names, ...words.loading.records]
  if (id === 'standard') return [...words.codes, ...words.names['standard'] ?? []]
  if (id === 'link-scheme') return [...words.schemes, ...words.names['link-scheme'] ?? []]
  return words.names[id] ?? []
}

function rowOf (item: IndexItem): Row {
  const info = TYPES.find((each) => each.type === item.id)
  return {
    id: `integrations-${item.id}`,
    label: item.label,
    help: info?.blurb ?? OTHER_WORDS[item.id] ?? '',
    ...(item.id === 'loading' ? { helpFor: (state: SettingsState) => loadingWords(state.profile.words.loading.records) } : {}),
    keywords: ['integrations', ...(KEYWORDS[item.id] ?? [])],
    keywordsFor: (state) => namesOf(item.id, state),
    rest: restFor(item.place),
    control: { type: 'info', text: () => '' }
  }
}

const ROWS: readonly Row[] = [
  {
    id: 'integrations-add',
    label: 'Add an integration from a site',
    help: 'Install a node, name resolver, Web3 Score provider, tunnel, search engine or link handler that a site offers.',
    keywords: ['integrations', 'add', 'install', 'from a site', 'remove', 'back to the built-in'],
    rest: '',
    control: { type: 'info', text: () => '' }
  },
  ALL_PACKAGES_ROW,
  ...INDEX.filter((item): item is IndexItem => item !== 'separator').map(rowOf)
]

/** The rows of the packages the browser holds, which the page reads after it opens. */
let packageRows: readonly Row[] = []

export const integrations: Section = {
  id: 'integrations',
  title: 'Integrations',
  intro: SUBTITLE,
  get rows () { return [...ROWS, ...packageRows] },
  body: mountIntegrations,
  watchAttention: (set, shown) => {
    watchAttention(set, shown)
    watchPackages((cards: readonly PackageCard[]) => { packageRows = cards.map(packageRow) })
  }
}

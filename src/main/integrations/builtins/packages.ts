// The packages this build ships: which built-in rows, and which always-on protocols that are no row, make up IPFS, Swarm, Ethereum and the rest. A
// package is the name (`orivon.<x>`, which only a built-in may take: `RESERVED_PACKAGE_PREFIX`), a title, the mark its card shows, and its members.
// A row that is not listed is one of two kinds: a row that is no integration of its own (the engine row of a group of name resolvers, a stand-in of
// the load order, the "ask each time" and the "don't open through Orivon" rows of a link scheme), which no package holds, or one of a family named below. A unit test lists every row
// this build describes and fails for one that no package holds or two do, so a feature that ships a built-in adds its row here with it.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { SYSTEM_LINK_ROW_PREFIX } from '../../../integrations/registry-model.js'
import { markOf } from './marks.js'

export interface BuiltinPackage {
  /** `orivon.<x>`. */
  readonly name: string
  readonly title: string
  /** What the card says in one line; none for a package of one row, whose own page says what it does. */
  readonly summary?: string
  /** The id of the bundled mark the card shows (`marks.ts`); absent for a package whose row names none. */
  readonly mark?: string
  /** The registry's rows of the package, by id: an integration with several keys is one member. */
  readonly rows: readonly string[]
  /** The ids of the always-on protocols of `src/protocols/builtin.ts` the package stands for: members that are no row, and no switch. */
  readonly protocols?: readonly string[]
  /** The package has a page of its own, at `orivon://integrations/GUI/<name>`. */
  readonly gui?: true
}

const single = (row: string, name: string, title: string, extra: Partial<BuiltinPackage> = {}): BuiltinPackage => {
  const mark = markOf(row)
  return { name, title, ...(mark === undefined ? {} : { mark }), rows: [row], ...extra }
}

const ethereumLists = ['builtin:eth-metamask', 'builtin:eth-legacy', 'builtin:eth-ledger-live']
const bitcoinLists = ['builtin:btc-bip84', 'builtin:btc-bip86', 'builtin:btc-bip84-testnet', 'builtin:btc-bip86-testnet', 'builtin:btc-bip84-regtest', 'builtin:btc-bip86-regtest']

/** In the order the shelf shows them. */
export const BUILTIN_PACKAGES: readonly BuiltinPackage[] = [
  { name: 'orivon.ipfs', title: 'IPFS', summary: 'Fetches, checks and serves content by its content id, and publishes your folders.', mark: 'ipfs', rows: ['builtin:ipfs-node', 'builtin:load-ipfs-node', 'builtin:load-ipfs-gateways'], protocols: ['ipfs'], gui: true },
  { name: 'orivon.swarm', title: 'Swarm', summary: 'Reads and publishes sites on Swarm, and buys the storage they need.', mark: 'swarm', rows: ['builtin:swarm-node', 'builtin:load-swarm-node'], protocols: ['swarm'], gui: true },
  { name: 'orivon.ethereum', title: 'Ethereum', summary: 'A light client that checks every Ethereum answer against the chain.', mark: 'helios', rows: ['builtin:helios', 'builtin:load-web3', 'builtin:web3'] },
  { name: 'orivon.ens', title: 'ENS', summary: 'Turns .eth names into the records that say where a site is.', mark: 'ens', rows: ['builtin:ens'], protocols: ['ens'] },
  {
    name: 'orivon.wallet',
    title: 'Orivon Wallet',
    summary: 'Your keys, your addresses and the ways you pay.',
    mark: 'orivon',
    rows: ['builtin:orivon-mnemonic', 'builtin:saved-passwords', 'builtin:orivon-ethereum', 'builtin:orivon-bitcoin', 'builtin:orivon-nostr', 'builtin:passwords', ...ethereumLists, ...bitcoinLists, 'builtin:nostr-nip06', 'builtin:direct-transfer', 'builtin:payment-sheet'],
    gui: true
  },
  single('builtin:nym', 'orivon.nym', 'Nym'),
  single('builtin:socks5', 'orivon.socks5', 'SOCKS5'),
  single('builtin:esplora', 'orivon.mempool', 'Bitcoin'),
  single('builtin:chainlink-prices', 'orivon.chainlink', 'Chainlink'),
  single('builtin:gnosis-light-client', 'orivon.gnosis', 'Gnosis'),
  { name: 'orivon.ethfs', title: 'EthFS', mark: 'ethereum', rows: ['builtin:ethfs', 'builtin:load-ethfs'], protocols: ['ethfs'] },
  { name: 'orivon.thorchain', title: 'THORChain', mark: 'thorchain', rows: ['builtin:thornode', 'builtin:thorchain'] },
  { name: 'orivon.boltz', title: 'Boltz', mark: 'boltz', rows: ['builtin:boltz', 'builtin:boltz-swap'] },
  single('builtin:uniswap', 'orivon.uniswap', 'Uniswap'),
  single('builtin:attila', 'orivon.attila', 'Attila'),
  single('builtin:orivon-agent', 'orivon.agent', 'Orivon Agent', { gui: true }),
  single('builtin:ublock', 'orivon.ublock', 'uBlock Origin', { gui: true }),
  single('builtin:search-web3-explore', 'orivon.explore', 'Web3 Explore'),
  single('builtin:search-duckduckgo', 'orivon.duckduckgo', 'DuckDuckGo'),
  single('builtin:search-brave', 'orivon.brave', 'Brave Search'),
  single('builtin:search-google', 'orivon.google', 'Google'),
  single('builtin:search-bing', 'orivon.bing', 'Bing'),
  single('builtin:search-startpage', 'orivon.startpage', 'Startpage'),
  single('builtin:search-mojeek', 'orivon.mojeek', 'Mojeek'),
  single('builtin:search-qwant', 'orivon.qwant', 'Qwant'),
  single('builtin:search-ecosia', 'orivon.ecosia', 'Ecosia'),
  single('builtin:sqlite3', 'orivon.sqlite', 'SQLite'),
  single('builtin:newtab', 'orivon.newtab', 'New tab'),
  single('builtin:featured', 'orivon.featured', 'Featured'),
  { name: 'orivon.web', title: 'Web', summary: 'Loads a site from its own server, or from the address its owner chose.', mark: 'orivon', rows: ['builtin:load-owner', 'builtin:load-https', 'builtin:load-http'] }
]

/** The package every standard of Orivon's own belongs to: one row for each standard, whatever the build defines. */
export const STANDARDS_PACKAGE: BuiltinPackage = { name: 'orivon.standards', title: 'Orivon Standards', summary: 'The codes Orivon defines, which sites use to ask for things.', mark: 'orivon', rows: [] }
const STANDARD_ROW_PREFIX = 'builtin:std-'

/** The rows of a model connection the person made: `builtin:model-<12 hex>`, each a package of its own, named by its id. */
const MODEL_ROW = /^builtin:(model-[a-f0-9]{12})$/

type Described = Pick<NewBuiltIn, 'id' | 'name'> & { readonly placeholder?: true, readonly engine?: true, readonly icon?: string }

/** The rows that are no integration of their own, and so no package's member: a stand-in of the load order, the engine row of a group, the rows that make a link scheme ask each time or send its links to the system. */
export const isNoPackageRow = (row: Pick<Described, 'id' | 'placeholder' | 'engine'>): boolean => row.placeholder === true || row.engine === true || row.id.startsWith('builtin:ask-') || row.id.startsWith(SYSTEM_LINK_ROW_PREFIX)

const BY_ROW: ReadonlyMap<string, readonly BuiltinPackage[]> = (() => {
  const held = new Map<string, BuiltinPackage[]>()
  for (const each of BUILTIN_PACKAGES) for (const row of each.rows) held.set(row, [...held.get(row) ?? [], each])
  return held
})()

/** The package a model connection's row makes, which has the row's own name for its title. */
export function modelPackageOf (row: Described): BuiltinPackage | undefined {
  const id = MODEL_ROW.exec(row.id)?.[1]
  return id === undefined ? undefined : { name: `orivon.${id}`, title: row.name, ...(row.icon === undefined ? {} : { mark: row.icon }), rows: [row.id] }
}

/** Every package that holds the row `row`: none for a row that is no integration of its own, one for any other. A test holds the build's rows to that. */
export function packagesHolding (row: Described): readonly BuiltinPackage[] {
  if (isNoPackageRow(row)) return []
  const listed = BY_ROW.get(row.id) ?? []
  const standard = row.id.startsWith(STANDARD_ROW_PREFIX) ? [STANDARDS_PACKAGE] : []
  const model = modelPackageOf(row)
  return [...listed, ...standard, ...(model === undefined ? [] : [model])]
}

/** The name of the package that holds the row `row`, or undefined when it holds none. */
export const packageNameOfRow = (row: Described): string | undefined => packagesHolding(row)[0]?.name

/** The order a package stands in: the shelf's, then the standards, then the connections the person made. */
export const BUILTIN_ORDER: readonly string[] = [...BUILTIN_PACKAGES.map((each) => each.name), STANDARDS_PACKAGE.name]

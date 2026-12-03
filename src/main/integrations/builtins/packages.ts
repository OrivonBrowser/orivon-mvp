// The packages this build ships: which built-in rows, and which always-on protocols that are no row, make up IPFS, Swarm, Ethereum and the rest. A
// package is the name (`orivon.<x>`, which only a built-in may take: `RESERVED_PACKAGE_PREFIX`), a title, the mark its card shows, and its members.
// A row that is not listed is one of two kinds: a row that is no integration of its own (the engine row of a group of name resolvers, a stand-in of
// the load order, the "ask each time" and the "don't open through Orivon" rows of a link scheme), which no package holds, or one of a family a package
// names by `rowPrefix` (the rows of the standards). A unit test lists every row
// this build describes and fails for one that no package holds or two do, so a feature that ships a built-in adds its row here with it.
import type { ExtensionIntegration } from '../../../contracts/index.js'
import { COMPONENTS_PACKAGE, SCORE_PROVIDER_ROWS } from '../../../packages/components/main/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { SYSTEM_LINK_ROW_PREFIX } from '../../../integrations/registry-model.js'
import { EXTENSIONS_DECLARATIONS, EXTENSIONS_MARK, EXTENSIONS_NAME, EXTENSIONS_ORIGIN, EXTENSIONS_SUMMARY, EXTENSIONS_TITLE } from '../../../packages/extensions/main/index.js'
import { markOf } from './marks.js'
import { STANDARD_ID_PREFIX } from './standards.js'

export interface BuiltinPackage {
  /** `orivon.<x>`. */
  readonly name: string
  readonly title: string
  /** What the card says in one line; none for a package of one row, whose own page says what it does. */
  readonly summary?: string
  /** The origin the package's rows that are only a declaration are served as (`NewBuiltIn.hosted`), under the name the browser reserves for its own integrations. */
  readonly origin?: string
  /** The id of the bundled mark the card shows (`marks.ts`); absent for a package whose row names none. */
  readonly mark?: string
  /** The registry's rows of the package, by id: an integration with several keys is one member. */
  readonly rows: readonly string[]
  /** Every row whose id starts with this belongs to the package too, whatever the build defines: the rows made one for each standard module, which no table can list. */
  readonly rowPrefix?: string
  /** The ids of the always-on protocols of `src/protocols/builtin.ts` the package stands for: members that are no row, and no switch. */
  readonly protocols?: readonly string[]
  /** The package has a page of its own, at `orivon://integrations/GUI/<name>`. */
  readonly gui?: true
  /** The origin the package's own files are said to come from, a name under the reserved one: what the rows of an extension it carries are filed under (`IntegrationEntry.carrier`). */
  readonly origin?: string
  /**
   * The browser extensions the package carries in its own files, each as a site's manifest declares one. The package stands and offers Add for each while the browser holds none; the extension added
   * from one is a row of the Extension type like any a site carries, filed under this package by `origin`.
   */
  readonly carries?: readonly ExtensionIntegration[]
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
  {
    name: 'orivon.nodes',
    title: 'Default nodes',
    summary: 'The nodes the browser reads Bitcoin, Chainlink prices and Gnosis Chain from.',
    mark: 'orivon',
    // A node moves in or out of this package by moving its row.
    rows: ['builtin:esplora', 'builtin:chainlink-prices', 'builtin:gnosis-light-client']
  },
  { name: 'orivon.ethfs', title: 'EthFS', mark: 'ethereum', rows: ['builtin:ethfs', 'builtin:load-ethfs'], protocols: ['ethfs'] },
  { name: 'orivon.og', title: '.og names', summary: 'Turns .og names, from the Linagee registry, into the records that say where a site is.', mark: 'orivon', rows: ['builtin:og'], protocols: ['og'] },
  { name: 'orivon.thorchain', title: 'THORChain', mark: 'thorchain', rows: ['builtin:thornode', 'builtin:thorchain'] },
  { name: 'orivon.boltz', title: 'Boltz', mark: 'boltz', rows: ['builtin:boltz', 'builtin:boltz-swap'] },
  single('builtin:uniswap', 'orivon.uniswap', 'Uniswap'),
  {
    name: 'orivon.search',
    title: 'Default search',
    summary: 'The search engines the address bar can use, Web3 Explore among them.',
    mark: 'explore',
    rows: [
      'builtin:search-web3-explore', 'builtin:search-duckduckgo', 'builtin:search-brave', 'builtin:search-google', 'builtin:search-bing',
      'builtin:search-startpage', 'builtin:search-mojeek', 'builtin:search-qwant', 'builtin:search-ecosia'
    ]
  },
  { name: EXTENSIONS_NAME, title: EXTENSIONS_TITLE, summary: EXTENSIONS_SUMMARY, mark: EXTENSIONS_MARK, rows: [], origin: EXTENSIONS_ORIGIN, carries: EXTENSIONS_DECLARATIONS, gui: true },
  single('builtin:sqlite3', 'orivon.sqlite', 'SQLite'),
  {
    ...COMPONENTS_PACKAGE,
    mark: 'orivon',
    rows: ['builtin:load-owner', 'builtin:load-https', 'builtin:load-http', 'builtin:newtab', 'builtin:featured', 'builtin:socks5', ...SCORE_PROVIDER_ROWS.map((each) => each.rowId), 'builtin:orivon-agent'],
    rowPrefix: STANDARD_ID_PREFIX
  }
]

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
  const prefixed = BUILTIN_PACKAGES.filter((each) => each.rowPrefix !== undefined && row.id.startsWith(each.rowPrefix))
  const model = modelPackageOf(row)
  return [...listed, ...prefixed, ...(model === undefined ? [] : [model])]
}

/** The name of the package that holds the row `row`, or undefined when it holds none. */
export const packageNameOfRow = (row: Described): string | undefined => packagesHolding(row)[0]?.name

/** The built-in package named `name`, or undefined for a name no built-in package holds. */
export const builtinPackageNamed = (name: string): BuiltinPackage | undefined => BUILTIN_PACKAGES.find((each) => each.name === name)

/** The built-in package whose own files are said to come from `origin`, or undefined for any other origin. */
export const builtinPackageAt = (origin: string): BuiltinPackage | undefined => BUILTIN_PACKAGES.find((each) => each.origin === origin)

/** The declaration `id` of the extensions the built-in package `name` carries, or undefined when it carries none by that id. */
export const carriedDeclaration = (name: string, id: string): ExtensionIntegration | undefined => builtinPackageNamed(name)?.carries?.find((each) => each.id === id)

/** The order a package stands in: the shelf's, then the connections the person made. */
export const BUILTIN_ORDER: readonly string[] = BUILTIN_PACKAGES.map((each) => each.name)

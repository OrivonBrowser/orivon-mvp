// The mark each built-in shows beside its name: the id of a file the renderer bundles (`src/renderer/assets/integrations/`, and the
// tunnel list's Nym logo). It is listed here by row id, so the file that describes a feature's rows says what they do and not how
// they look. A service shows its own mark; a feature of Orivon's own shows Orivon's, never a third party's. A row not listed keeps
// the letter tile, and no row this build ships is left out (a test lists any that is).
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { SYSTEM_LINK_ROW_PREFIX } from '../../../integrations/registry-model.js'

const ORIVON = 'orivon'

const MARK_OF_ROW: Readonly<Record<string, string>> = {
  'builtin:ipfs-node': 'ipfs',
  'builtin:load-ipfs-node': 'ipfs',
  'builtin:load-ipfs-gateways': 'ipfs',
  'builtin:swarm-node': 'swarm',
  'builtin:load-swarm-node': 'swarm',
  'builtin:load-ethfs': 'ethereum',
  'builtin:load-web3': 'ethereum',
  'builtin:helios': 'helios',
  'builtin:esplora': 'mempool',
  'builtin:chainlink-prices': 'chainlink',
  'builtin:ethfs': 'ethereum',
  'builtin:thornode': 'thorchain',
  'builtin:thorchain': 'thorchain',
  'builtin:boltz': 'boltz',
  'builtin:boltz-swap': 'boltz',
  'builtin:uniswap': 'uniswap',
  'builtin:ens': 'ens',
  'builtin:og': ORIVON,
  'builtin:nym': 'nym',
  'builtin:ublock': 'ublock',
  'builtin:search-web3-explore': 'explore',
  'builtin:search-duckduckgo': 'duckduckgo',
  'builtin:search-startpage': 'startpage',
  'builtin:search-brave': 'brave',
  'builtin:search-mojeek': 'mojeek',
  'builtin:search-qwant': 'qwant',
  'builtin:search-google': 'google',
  'builtin:search-bing': 'bing',
  'builtin:search-ecosia': 'ecosia',
  'builtin:gnosis-light-client': 'gnosis',
  'builtin:orivon-ethereum': 'ethereum',
  'builtin:eth-metamask': 'ethereum',
  'builtin:eth-legacy': 'ethereum',
  'builtin:eth-ledger-live': 'ledger',
  'builtin:orivon-bitcoin': 'bitcoin',
  'builtin:btc-bip84': 'bitcoin',
  'builtin:btc-bip86': 'bitcoin',
  'builtin:btc-bip84-testnet': 'bitcoin',
  'builtin:btc-bip86-testnet': 'bitcoin',
  'builtin:btc-bip84-regtest': 'bitcoin',
  'builtin:btc-bip86-regtest': 'bitcoin',
  'builtin:orivon-nostr': 'nostr',
  'builtin:nostr-nip06': 'nostr',
  'builtin:load-owner': ORIVON,
  'builtin:load-https': ORIVON,
  'builtin:load-http': ORIVON,
  'builtin:socks5': ORIVON,
  'builtin:newtab': ORIVON,
  'builtin:featured': ORIVON,
  'builtin:attila': ORIVON,
  'builtin:payment-sheet': ORIVON,
  'builtin:orivon-mnemonic': ORIVON,
  'builtin:saved-passwords': ORIVON,
  'builtin:passwords': ORIVON,
  'builtin:direct-transfer': ORIVON,
  'builtin:orivon-agent': ORIVON,
  'builtin:web3': ORIVON
}

/**
 * The stand-ins that hold the place of a record type no source gathers yet show the type's own mark. They are kept out of `MARK_IDS`: a
 * stand-in is a place and no source, so an installed integration that is Arweave's or BitTorrent's keeps its own icon and its name.
 */
const MARK_OF_PLACE: Readonly<Record<string, string>> = {
  'builtin:no-source-arw': 'arweave',
  'builtin:no-source-magnet': 'bittorrent'
}

/** The row ids this table names, so a test can tell one that no longer exists. */
export const MARKED_ROW_IDS: readonly string[] = [...Object.keys(MARK_OF_ROW), ...Object.keys(MARK_OF_PLACE)]

/** The ids of the marks the built-ins show: the services and features an installed integration may not be named as. */
export const MARK_IDS: readonly string[] = [...new Set(Object.values(MARK_OF_ROW))]

/** The rows made one for each standard and two for each link scheme (asking each time, and sending its links to the system) are all Orivon's own. */
const ORIVON_PREFIXES: readonly string[] = ['builtin:std-', 'builtin:ask-', SYSTEM_LINK_ROW_PREFIX]

/** The mark of the built-in row `id`: listed above, Orivon's for a row of a family that is its own, else none. */
export function markOf (id: string): string | undefined {
  return MARK_OF_ROW[id] ?? MARK_OF_PLACE[id] ?? (ORIVON_PREFIXES.some((prefix) => id.startsWith(prefix)) ? ORIVON : undefined)
}

/** `rows`, each with the mark it shows; a row that already names one keeps it. */
export function withMarks (rows: readonly NewBuiltIn[]): NewBuiltIn[] {
  return rows.map((row) => {
    const icon = row.icon ?? markOf(row.id)
    return icon === undefined ? row : { ...row, icon }
  })
}

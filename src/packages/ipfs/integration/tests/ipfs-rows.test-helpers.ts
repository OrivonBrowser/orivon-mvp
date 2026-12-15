// The IPFS package's two rows as a spec that is not about the package stands them in the person's order: the ids the registry gives them (`<origin>#<declaration>@<record>.<row>`),
// the entries a registry holds for them with the words the declaration gives, and the order a fresh profile has once the package is installed. A spec that only needs "a node row
// that is On and a gateways row that Asks" takes these rather than naming a row id of its own, so a change to the declaration reaches it.
import { loadRowEntryId } from '../../../../integrations/load-rows.js'
import { DEFAULT_LOAD_ORDER, rowWordsOf } from '../../../../protocols/resolution/load-order.js'
import type { InstalledRow, InstalledRows, LoadMode, LoadRow, RowWords } from '../../../../protocols/resolution/load-order.js'
import { IPFS_NODE_DECLARATION_ID } from '../../node/declaration.js'
import { GATEWAYS_ROW, IPFS_DECLARATION, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../declaration.js'

/** The origin the package's page is served at, which its rows' ids are made from. */
export const IPFS_ORIGIN = 'https://ipfs.orivon.eth'
export const NODE_ROW_ID = loadRowEntryId(IPFS_ORIGIN, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW)
export const GATEWAYS_ROW_ID = loadRowEntryId(IPFS_ORIGIN, IPFS_DECLARATION_ID, IPFS_RECORD, GATEWAYS_ROW)
/** The registry's id of the node itself, the integration the node row reads through: what its Health card is named by. */
export const NODE_ID = `${IPFS_ORIGIN}#${IPFS_NODE_DECLARATION_ID}`

const installedOf = (own: string): InstalledRow => {
  const declared = IPFS_DECLARATION.loadRows?.find((row) => row.id === own)
  return {
    type: 'ipfs',
    name: IPFS_DECLARATION.name,
    integration: IPFS_DECLARATION.name,
    ...(declared === undefined ? {} : { source: declared.source ?? IPFS_DECLARATION.name, note: declared.note ?? IPFS_DECLARATION.name, ...(declared.offer === undefined ? {} : { offer: declared.offer }), ...(declared.yes === undefined ? {} : { yes: declared.yes }) })
  }
}

/** The two rows as the registry holds them (`InstalledRows`), worded as the declaration words them. */
export const IPFS_INSTALLED_ROWS: InstalledRows = { [NODE_ROW_ID]: installedOf(NODE_ROW), [GATEWAYS_ROW_ID]: installedOf(GATEWAYS_ROW) }

/** `{ installed }` for a registry source registered under one of the package's rows, nothing for any other row: how a spec registers a source under a row id. */
export const asIpfsRow = (row: string): { readonly installed?: InstalledRow } => IPFS_INSTALLED_ROWS[row] === undefined ? {} : { installed: IPFS_INSTALLED_ROWS[row] as InstalledRow }

/**
 * The two rows as the registry holds them when the reader behind each hashes every block of IPFS content itself (`checksIdentity`): the walk takes the identity such a reader reports as the check of
 * the bytes, up to the reader's own level, and names that reader on the answer. A source that reports `cid:<cid>` through a row without that declaration is a word that checks nothing.
 */
export const IPFS_HASHING_ROWS: InstalledRows = { [NODE_ROW_ID]: { ...installedOf(NODE_ROW), checksIdentity: true }, [GATEWAYS_ROW_ID]: { ...installedOf(GATEWAYS_ROW), checksIdentity: true } }

/** `asIpfsRow` for a source that stands for a reader that hashes every block of the content itself. */
export const asHashingIpfsRow = (row: string): { readonly installed?: InstalledRow } => IPFS_HASHING_ROWS[row] === undefined ? {} : { installed: IPFS_HASHING_ROWS[row] as InstalledRow }

const wordsOf = (id: string): RowWords => rowWordsOf(id, IPFS_INSTALLED_ROWS) as RowWords

/** The words a row of the package goes by on every surface (its name, and the words of its offer), as the declaration gives them. */
export const IPFS_WORDS = { node: wordsOf(NODE_ROW_ID), gateways: wordsOf(GATEWAYS_ROW_ID) } as const

/**
 * `rows` with the package's two rows present (both after the first row, where the declaration places them for the built-in rows a profile starts with) and set as the IPFS source a
 * person chose: `node` has the node On and the gateways asking, `gateways` has the node Off and the gateways On.
 */
export function withIpfsRows (rows: readonly LoadRow[], source: 'node' | 'gateways'): LoadRow[] {
  const modes: Readonly<Record<string, LoadMode>> = source === 'node' ? { [NODE_ROW_ID]: 'on', [GATEWAYS_ROW_ID]: 'ask' } : { [NODE_ROW_ID]: 'off', [GATEWAYS_ROW_ID]: 'on' }
  const present = [NODE_ROW_ID, GATEWAYS_ROW_ID].every((id) => rows.some((row) => row.id === id))
  const full: LoadRow[] = present ? [...rows] : [
    ...rows.slice(0, 1), { id: NODE_ROW_ID, mode: 'on' }, { id: GATEWAYS_ROW_ID, mode: 'ask' }, ...rows.slice(1)
  ]
  return full.map((row) => modes[row.id] === undefined ? row : { id: row.id, mode: modes[row.id] as LoadMode })
}

/** The order a profile starts with once the package is installed: the built-in rows with the node On and the gateways asking. */
export const DEFAULT_WITH_IPFS: readonly LoadRow[] = withIpfsRows(DEFAULT_LOAD_ORDER, 'node')

// The order a person sets for loading a name: the rows, their text form and the edits made to them.
// Plain strings and data, so any surface (Integrations, site info, main, the verifier host) can read it.
// Rationale for the strict codec, and for the one place that names the table: README.md's Design notes.

import type { RecordType, SourceChecks } from './records.js'

/** How a row treats a record of its type: loads it, stops the walk to ask the person, or is skipped. */
export type LoadMode = 'on' | 'ask' | 'off'

/** One source of content, in the person's order. */
export interface LoadRow {
  readonly id: string
  readonly mode: LoadMode
}

/** The rows every build has, in the order a new profile starts with. */
export const BUILTIN_ROW_IDS = ['owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'https', 'http'] as const

/** What a built-in row is: the type of record it loads, and the modes a person may give it. */
export interface BuiltinRow {
  readonly id: typeof BUILTIN_ROW_IDS[number]
  readonly type: RecordType
  readonly modes: readonly LoadMode[]
  /** The part of the order a row that stands among the sources joins, which a row an integration declares lands by (`LoadRowDeclaration.place`). */
  readonly place?: 'early' | 'late'
}

export const BUILTIN_ROWS: readonly BuiltinRow[] = [
  { id: 'owner', type: 'contenthash', modes: ['on', 'off'] },
  { id: 'ipfs-node', type: 'ipfs', modes: ['on', 'ask', 'off'], place: 'early' },
  { id: 'swarm-node', type: 'bzz', modes: ['on', 'ask', 'off'], place: 'early' },
  { id: 'ethfs', type: 'ethfs', modes: ['on', 'ask', 'off'], place: 'early' },
  { id: 'ipfs-gateways', type: 'ipfs', modes: ['on', 'ask', 'off'], place: 'late' },
  { id: 'https', type: 'https', modes: ['on', 'ask', 'off'] },
  { id: 'http', type: 'http', modes: ['on', 'ask', 'off'] }
]

export const DEFAULT_LOAD_ORDER: readonly LoadRow[] = [
  { id: 'owner', mode: 'on' },
  { id: 'ipfs-node', mode: 'on' },
  { id: 'swarm-node', mode: 'on' },
  { id: 'ethfs', mode: 'on' },
  { id: 'ipfs-gateways', mode: 'ask' },
  { id: 'https', mode: 'on' },
  { id: 'http', mode: 'off' }
]

const MAX_LOAD_ORDER_TEXT = 8192
const MAX_ROW_ID = 512

/**
 * The id of a row an installed integration brings: the registry's id for it, `<origin>#<declarationId>`, and `@<record type>`
 * when the integration gathers several record types, since each of them is a row of its own in the table, and `.<row id>` after
 * that for a second row of one type (`loadRowEntryId`). A protocol's rows are always the longer form.
 */
const INSTALLED_ROW_ID = /^[a-z][a-z0-9+.-]*:\/\/[^\s#]+#[a-z0-9][a-z0-9._-]{0,63}(@[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]{0,31})?)?$/

/** Whether `id` names a row the table can hold: one of the built-in rows, or a row an installed integration brings. */
export function isRowId (id: unknown): id is string {
  if (typeof id !== 'string') return false
  return (BUILTIN_ROW_IDS as readonly string[]).includes(id) || (id.length <= MAX_ROW_ID && INSTALLED_ROW_ID.test(id))
}

export function encodeLoadOrder (rows: readonly LoadRow[]): string {
  return rows.map((row) => `${row.id}:${row.mode}`).join(' ')
}

/** An id that is a plain word: a built-in row's, never an installed row's, which names its origin. */
const PLAIN_ROW_WORD = /^[a-z][a-z0-9-]*$/

/**
 * The rows `text` spells, or undefined unless it names every built-in row exactly once with a mode that row allows (a row a later build added may be missing), and names no installed row twice.
 * A plain word that no built-in row has is a row a build retired: it is left out and the rows around it keep their places.
 */
export function parseLoadOrder (text: string): LoadRow[] | undefined {
  if (text.length === 0 || text.length > MAX_LOAD_ORDER_TEXT) return undefined
  const rows: LoadRow[] = []
  for (const part of text.split(' ')) {
    const colon = part.lastIndexOf(':')
    const id = part.slice(0, colon)
    const mode = part.slice(colon + 1)
    if (colon >= 1 && PLAIN_ROW_WORD.test(id) && !(BUILTIN_ROW_IDS as readonly string[]).includes(id) && (mode === 'on' || mode === 'ask' || mode === 'off')) continue
    if (colon < 1 || (mode !== 'on' && mode !== 'ask' && mode !== 'off') || !isRowId(id) || rows.some((row) => row.id === id)) return undefined
    const builtin = BUILTIN_ROWS.find((row) => row.id === id)
    if (builtin !== undefined && !builtin.modes.includes(mode)) return undefined
    rows.push({ id, mode })
  }
  const complete = withLaterRows(rows)
  return complete.filter((row) => BUILTIN_ROWS.some((builtin) => builtin.id === row.id)).length === BUILTIN_ROWS.length ? complete : undefined
}

/** The built-in rows a later build added: an order written before one existed holds no such row, and gains it. */
const LATER_ROWS: readonly BuiltinRow['id'][] = ['ethfs']

/** `rows` with each row of `LATER_ROWS` it lacks put right after the nearest row that comes before it in the recommended order, in the mode that order gives it. */
function withLaterRows (rows: readonly LoadRow[]): LoadRow[] {
  const complete = [...rows]
  for (const id of LATER_ROWS) {
    if (complete.some((row) => row.id === id)) continue
    const recommended = DEFAULT_LOAD_ORDER.findIndex((row) => row.id === id)
    const after = DEFAULT_LOAD_ORDER.slice(0, recommended).reverse().map((row) => complete.findIndex((each) => each.id === row.id)).find((index) => index >= 0)
    complete.splice(after === undefined ? 0 : after + 1, 0, { id, mode: DEFAULT_LOAD_ORDER[recommended]?.mode ?? 'on' })
  }
  return complete
}

export function isLoadOrderText (text: unknown): text is string {
  return typeof text === 'string' && parseLoadOrder(text) !== undefined
}

/** `rows` with the IPFS rows set as the one-choice IPFS source setting means them: `node` asks the gateways before using them, `gateways` skips the node. */
export function withIpfsSource (rows: readonly LoadRow[], source: 'node' | 'gateways'): LoadRow[] {
  const modes = source === 'node' ? { 'ipfs-node': 'on', 'ipfs-gateways': 'ask' } as const : { 'ipfs-node': 'off', 'ipfs-gateways': 'on' } as const
  return rows.map((row) => row.id === 'ipfs-node' || row.id === 'ipfs-gateways' ? { id: row.id, mode: modes[row.id] } : row)
}

/** The IPFS source `rows` amount to: the node while its row is On, the gateways when only their row is On, else none loads IPFS. */
export function ipfsSourceOf (rows: readonly LoadRow[]): 'node' | 'gateways' | undefined {
  const mode = (id: string): LoadMode | undefined => rows.find((row) => row.id === id)?.mode
  if (mode('ipfs-node') === 'on') return 'node'
  return mode('ipfs-gateways') === 'on' ? 'gateways' : undefined
}

/** `rows` with row `id` placed at `index` (clamped); the same array when it is already there or `id` is not a row. */
export function moveRow (rows: readonly LoadRow[], id: string, index: number): readonly LoadRow[] {
  const from = rows.findIndex((row) => row.id === id)
  if (from < 0) return rows
  const to = Math.max(0, Math.min(rows.length - 1, Math.trunc(index)))
  if (to === from) return rows
  const moved = [...rows]
  const [row] = moved.splice(from, 1)
  moved.splice(to, 0, row as LoadRow)
  return moved
}

/** One place up (`-1`) or down (`1`); the same array at either end. */
export function nudgeRow (rows: readonly LoadRow[], id: string, direction: -1 | 1): readonly LoadRow[] {
  const from = rows.findIndex((row) => row.id === id)
  return from < 0 ? rows : moveRow(rows, id, from + direction)
}

/** `rows` with row `id` set to `mode`; the same array when the row is absent or does not allow that mode. */
export function setMode (rows: readonly LoadRow[], id: string, mode: LoadMode): readonly LoadRow[] {
  const builtin = BUILTIN_ROWS.find((row) => row.id === id)
  if (builtin !== undefined && !builtin.modes.includes(mode)) return rows
  if (!rows.some((row) => row.id === id && row.mode !== mode)) return rows
  return rows.map((row) => row.id === id ? { id, mode } : row)
}

/** What a row of the registry has that the table reads: the registry's entries and the Integrations page's rows both do. */
export interface TableSource {
  readonly id: string
  readonly key: string
  readonly type: string
  readonly state: string
  readonly order: number
  readonly builtIn: boolean
  /** A row that holds a place and gathers nothing: it is no source, so the table the walk follows has no row for it. */
  readonly placeholder?: boolean
}

/** One row of the table, with the registry row it stands for. */
export interface TableRow<T extends TableSource = TableSource> {
  readonly row: LoadRow
  readonly source: T
}

const BUILTIN_ENTRY_PREFIX = 'builtin:load-'

/** The id the registry gives the built-in row `rowId`. */
export const loadEntryId = (rowId: string): string => `${BUILTIN_ENTRY_PREFIX}${rowId}`

/**
 * The table the registry holds: its data-gathering rows in the person's order, each as the row id this module uses and the
 * mode the row is in. A built-in that is not one of the rows this module defines is left out, and so is a mode its row does
 * not allow (it reads as Off), so what the table says is always something the walk can follow.
 */
export function loadTableOf<T extends TableSource> (sources: readonly T[]): TableRow<T>[] {
  const gathering = sources.filter((source) => source.type === 'data-gathering' && source.placeholder !== true).sort((a, b) => a.order - b.order)
  const perId = new Map<string, number>()
  for (const source of gathering) perId.set(source.id, (perId.get(source.id) ?? 0) + 1)
  const table: TableRow<T>[] = []
  for (const source of gathering) {
    const id = source.builtIn
      ? (source.id.startsWith(BUILTIN_ENTRY_PREFIX) ? source.id.slice(BUILTIN_ENTRY_PREFIX.length) : '')
      : (perId.get(source.id) === 1 ? source.id : `${source.id}@${source.key}`)
    if (!isRowId(id)) continue
    const wanted: LoadMode = source.state === 'on' || source.state === 'ask' ? source.state : 'off'
    const builtin = BUILTIN_ROWS.find((row) => row.id === id)
    table.push({ row: { id, mode: builtin !== undefined && !builtin.modes.includes(wanted) ? 'off' : wanted }, source })
  }
  return table
}

/** One place of the list the person orders: a source, or the stand-in for a record type no source gathers yet. */
export interface TableSlot<T extends TableSource = TableSource> extends TableRow<T> {
  /** The record type a stand-in holds the place of; absent for a source. Its row is Off and is never one the walk follows. */
  readonly gap?: string
}

/**
 * The places a surface draws, in the person's order: the table's rows, and a stand-in for each record type that has no
 * source in `sources` (an Off source still gathers its type). A stand-in whose type has a source is not drawn, yet it keeps its
 * place in the registry's list, so a place the person gave a type is there for it again once its last source goes.
 */
export function loadSlotsOf<T extends TableSource> (sources: readonly T[]): TableSlot<T>[] {
  const gathering = sources.filter((source) => source.type === 'data-gathering')
  const gathered = new Set(gathering.filter((source) => source.placeholder !== true).map((source) => source.key))
  const rows = new Map(loadTableOf(sources).map((each) => [each.source, each]))
  return gathering.sort((a, b) => a.order - b.order).flatMap((source): TableSlot<T>[] => {
    if (source.placeholder === true) return gathered.has(source.key) ? [] : [{ row: { id: source.id, mode: 'off' }, source, gap: source.key }]
    const row = rows.get(source)
    return row === undefined ? [] : [row]
  })
}

/**
 * Where `moved` goes in the registry's whole list of data-gathering rows when a surface puts it at `toIndex` of the places it
 * draws, counted without it. The two lists differ by the stand-ins a surface does not draw, which keep their places.
 */
export function listIndexFor<T extends TableSource> (sources: readonly T[], moved: T, toIndex: number): number {
  const others = sources.filter((source) => source.type === 'data-gathering' && source !== moved).sort((a, b) => a.order - b.order)
  const before = loadSlotsOf(sources).map((slot) => slot.source).filter((source) => source !== moved)[Math.max(0, Math.trunc(toIndex))]
  return before === undefined ? others.length : others.indexOf(before)
}

/**
 * The one name of the table, for every hint and link that points a person at it. `words` goes in sentences
 * ("set its row to On in <words>"), `short` in short labels ("Your order in <short>"), and `url` is the address
 * a link opens: the Loading view of Integrations, in Settings.
 */
export const LOAD_ORDER_PLACE = {
  words: 'Integrations, under Loading',
  short: 'Integrations',
  url: 'orivon://settings/integrations/loading'
} as const

/** The words every surface uses for a row, so Settings, site info and the error pages never word one differently. */
export interface RowWords {
  /** The record type, on a badge. */
  readonly badge: string
  /** The source as the Settings table draws it beside the badge. */
  readonly source: string
  /** The row as the table names it: its badge and its source, or the source alone when it has no badge of its own. Every surface that names a row says this. */
  readonly name: string
  /** What loading through the row proves or costs. */
  readonly note: string
  /** The button that loads the site through the row once. */
  readonly offer: string
  /** A clause for a page that cannot load through the row now. */
  readonly hint: string
  /** Why a site is loaded through the row, when the person said yes to it for one load ("because <this>"). */
  readonly yes: string
}

export const GENERIC_YES = 'you said yes to loading it this way, for this one load'

const rowWords = (badge: string, source: string, note: string, offer: string, yes = GENERIC_YES): RowWords => {
  const name = source.includes(badge) ? source : `${badge} ${source}`
  return { badge, source, name, note, offer, hint: `set the "${name}" row to On in ${LOAD_ORDER_PLACE.words}`, yes }
}

export const ROW_WORDS: Readonly<Record<typeof BUILTIN_ROW_IDS[number], RowWords>> = {
  owner: rowWords('Site Owner Default', 'Site Owner Default', 'tried through the rows of its type', "Load the owner's record once"),
  'ipfs-node': rowWords('IPFS', "Orivon's IPFS node", 'verified', "Load from Orivon's IPFS node once"),
  'swarm-node': rowWords('Swarm', "Orivon's Swarm node", 'verified', "Load from Orivon's Swarm node once"),
  ethfs: rowWords('EthFS', 'Files on Ethereum', 'verified; the Ethereum node you use sees which file you open', 'Load from Ethereum once'),
  'ipfs-gateways': rowWords('IPFS', 'Public gateways', 'verified; gateways see what you read', 'Load through public gateways once', 'you loaded this page through public gateways after your node could not serve it'),
  https: rowWords('HTTPS', "The site's server", 'server-trusted, or checked with a DDOC record', 'Load from its server once'),
  http: rowWords('HTTP', "The site's server", 'unprotected', 'Load from its server over HTTP once')
}

/**
 * The words of row `id`: a built-in row's, or the declaration's own for a row an installed integration brought and worded; undefined for anything else (a name
 * service, say, or an installed row whose declaration said nothing of it).
 */
export function rowWordsOf (id: string, installed?: InstalledRows): RowWords | undefined {
  if (Object.hasOwn(ROW_WORDS, id)) return ROW_WORDS[id as keyof typeof ROW_WORDS]
  const own = installed !== undefined && Object.hasOwn(installed, id) ? installed[id] : undefined
  if (own?.note === undefined) return undefined
  const source = own.source ?? own.name
  return rowWords(badgeOfType(own.type), source, own.note, own.offer ?? `Load from ${source} once`, own.yes)
}

/**
 * What a surface knows of a row an installed integration brought: the type of record it loads, the name its declaration gave it and, when the declaration
 * worded the row (`LoadRowDeclaration`), the words: `source` beside the badge, `note`, `offer` and `yes`. `integration` is the name of the integration that
 * reads the row, set on a row of a protocol, whose records are loaded by asking it.
 */
export interface InstalledRow {
  readonly type: RecordType
  readonly name: string
  readonly source?: string
  readonly note?: string
  readonly offer?: string
  readonly yes?: string
  readonly integration?: string
}

/** The rows installed integrations brought, by the row id the table spells (`<origin>#<declarationId>`). */
export type InstalledRows = Readonly<Record<string, InstalledRow>>

const BADGES: Readonly<Partial<Record<RecordType, string>>> = { ipfs: 'IPFS', bzz: 'Swarm', arw: 'Arweave', magnet: 'Torrent', ethfs: 'EthFS', web3: 'Web3', https: 'HTTPS', http: 'HTTP' }

/** The type of record row `id` loads: a built-in row's, or the installed row's; undefined for an id that is neither. */
export function rowTypeOf (id: string, installed?: InstalledRows): RecordType | undefined {
  return BUILTIN_ROWS.find((row) => row.id === id)?.type ?? (installed !== undefined && Object.hasOwn(installed, id) ? installed[id]?.type : undefined)
}

/** The badge the table puts before a row that loads records of `type`. */
export const badgeOfType = (type: string): string => BADGES[type as RecordType] ?? type.toUpperCase()

/** The name every surface gives a row an installed integration brought: its record type's badge and the declaration's name, as `rowWords` makes a built-in row's. */
export function installedRowName (row: InstalledRow): string {
  const badge = badgeOfType(row.type)
  const source = row.source ?? row.name
  return source.includes(badge) ? source : `${badge} ${source}`
}

/** How a person is told about a row: the name the Settings table gives it, the name an installed integration's row goes by, or the id itself for what is not a row. */
export function rowNameOf (id: string, installed?: InstalledRows): string {
  const own = installed !== undefined && Object.hasOwn(installed, id) ? installed[id] : undefined
  return own === undefined ? rowWordsOf(id)?.name ?? id : installedRowName(own)
}

/** What stands behind a source's bytes, in the words every surface uses, and how loudly: `ok` every byte was checked, `warn` nothing vouches for them, `danger` they travelled in the clear. */
export const CHECK_WORDS: Readonly<Record<SourceChecks, { readonly words: string, readonly tone: 'ok' | 'warn' | 'danger' }>> = {
  verified: { words: 'verified', tone: 'ok' },
  ddoc: { words: 'checked against its DDOC tree', tone: 'ok' },
  unchecked: { words: 'not checked', tone: 'warn' },
  unprotected: { words: 'unprotected', tone: 'danger' }
}

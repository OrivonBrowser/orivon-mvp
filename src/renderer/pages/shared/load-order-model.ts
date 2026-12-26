// What the load order's rows say, with no DOM: the rows as the page holds them, the note, the line of what a row serves, its origin,
// which loader answers first and the count over the list. `load-order-view.ts` draws them; Settings reads `loadOrderSummary` for
// its one line. Pure.
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import { quotedWords } from '../../../trust/quoted-words.js'
import { BUILTIN_ROW_IDS, loadSlotsOf, rowWordsOf } from '../../../protocols/resolution/load-order.js'
import type { LoadRow, TableSource } from '../../../protocols/resolution/load-order.js'
import { recordTypeName } from '../../../protocols/resolution/record-type-words.js'
import { recordTypeDefinition } from '../../../standards/record-types/index.js'

/** How a row's health reads: the words and the tone of the dot before them. */
export interface LoadHealth {
  readonly words: string
  readonly tone: 'ok' | 'warn' | 'danger' | 'idle'
}

/**
 * One row of the table, as the registry holds it: the row, its mode and the words a source it does not know is drawn with.
 * The row of a record type no source gathers yet is Off, whatever mode it is asked for, and is drawn without one.
 */
export interface LoadOrderRow extends LoadRow {
  /** How a surface names the row. */
  readonly name: string
  /** The record type an installed row gathers, drawn as its badge. */
  readonly kind?: string
  /** The site that brought an installed row. */
  readonly site?: string
  /** The server an installed row asks for its records, when its declaration names one. */
  readonly endpoint?: string
  /** What the integration that brought the row says loading through it proves or costs, in its own words. */
  readonly note?: string
  /** Whether the row is a source Orivon ships. */
  readonly builtIn: boolean
  /** The record type whose place this row holds, when no source gathers it yet. */
  readonly gap?: string
  /** What the Web3 Score providers say of the integration the row is, as the mark it wears; none for the place of a record type no source gathers. */
  readonly mark?: IntegrationMark
  /** The id of the bundled mark a built-in row, or the place of a record type, shows beside its name. */
  readonly icon?: string
  /** The `data:` URL of the icon main vetted for an installed row. */
  readonly iconUrl?: string
  /** How the registry says the row is doing; none for the place of a record type no source gathers. */
  readonly health?: LoadHealth
}

/** What a row of the registry has that the table reads, with the words it is named by. */
export type LoadOrderSource = TableSource & { readonly name: string, readonly site?: string, readonly endpoint?: string, readonly rowNote?: string, readonly mark?: IntegrationMark, readonly icon?: string, readonly iconUrl?: string }

/** The rows of the table from what the Integrations page holds of the registry; `healthOf` words each source's health. */
export function loadOrderRowsOf<T extends LoadOrderSource> (sources: readonly T[], healthOf?: (source: T) => LoadHealth): LoadOrderRow[] {
  return loadSlotsOf(sources).map(({ row, source, gap }) => ({
    ...row,
    name: source.name,
    builtIn: source.builtIn && gap === undefined,
    ...(gap !== undefined ? { gap } : source.builtIn ? {} : { kind: source.key }),
    ...(source.site === undefined ? {} : { site: source.site }),
    ...(source.endpoint === undefined ? {} : { endpoint: source.endpoint }),
    ...(source.rowNote === undefined ? {} : { note: source.rowNote }),
    ...(source.mark === undefined ? {} : { mark: source.mark }),
    ...(source.icon === undefined ? {} : { icon: source.icon }),
    ...(source.iconUrl === undefined ? {} : { iconUrl: source.iconUrl }),
    ...(gap !== undefined || healthOf === undefined ? {} : { health: healthOf(source) })
  }))
}

/** What each built-in row says about itself beside its source; the badge and the source come from ROW_WORDS. */
const NOTES: Readonly<Record<typeof BUILTIN_ROW_IDS[number], string>> = {
  owner: "The record the name's owner set as its content, loaded through the rows of its type below",
  https: 'Checked file by file when the name has a DDOC record; otherwise the server is trusted and the page is marked Web2',
  http: 'Anyone on the network can change what it sends'
}

/**
 * What the table says of a row that comes from an installed source: it was brought by a site, and the site's own words name it. The words the integration gave the
 * row (`note`) are quoted after that, so a row can never read as one of the browser's own. A row that asks a server for content of a record type only a block-hashing reader checks says so, since every
 * block it gets is checked and the server learns which content is opened.
 */
export function installedNote (row: LoadOrderRow): string {
  const brought = row.site === undefined ? 'An integration you added' : `Brought by ${row.site}`
  const server = row.endpoint !== undefined && URL.canParse(row.endpoint) ? new URL(row.endpoint).host : undefined
  const says = row.note === undefined ? brought : `${brought}, which says: ${quotedWords(row.note)}`
  return server !== undefined && recordTypeDefinition(row.kind ?? '')?.readerChecks === true ? `Verified. ${says}; ${server} sees which content you open` : says
}

/** The note under a row: a built-in's own words, or what an installed row's site says. */
export function noteOf (row: LoadOrderRow): string {
  return rowWordsOf(row.id) === undefined ? installedNote(row) : NOTES[row.id as typeof BUILTIN_ROW_IDS[number]]
}

/** The name of a row's source as the ladder and the path call it: a built-in's own words, else the name the registry gave it. */
export const sourceNameOf = (row: Pick<LoadOrderRow, 'id' | 'name'>): string => rowWordsOf(row.id)?.source ?? row.name

/** The badge a row carries: the record type it loads. None for the owner's default, which loads no type of its own. */
export function badgeOf (row: Pick<LoadOrderRow, 'id' | 'kind'>): string | null {
  return row.id === 'owner' ? null : rowWordsOf(row.id)?.badge ?? recordTypeName(row.kind ?? '')
}

/** What a row serves, as the line under its name reads: "Serves" then the badge and `text`, or `text` alone. */
export function servesOf (row: Pick<LoadOrderRow, 'id' | 'kind'>): { readonly badge: string | null, readonly text: string } {
  const badge = badgeOf(row)
  return badge === null || badge === '' ? { badge: null, text: "the owner's default record" } : { badge, text: 'records' }
}

/** Where a row came from: Orivon for a built-in, else the site that brought it. */
export const originOf = (row: Pick<LoadOrderRow, 'builtIn' | 'site'>): string => row.builtIn ? 'Built in' : row.site ?? 'Added by you'

/** A loader fetches a site's files: any row but the owner's default (a choice of record, which loads nothing) and the place of a record type no source gathers. */
export const isLoader = (row: Pick<LoadOrderRow, 'id' | 'gap'>): boolean => row.gap === undefined && row.id !== 'owner'

/** The id of the loader asked first: the first that is On, or asks first. */
export const leadOf = (rows: readonly Pick<LoadOrderRow, 'id' | 'gap' | 'mode'>[]): string | undefined => rows.find((row) => isLoader(row) && row.mode !== 'off')?.id

/** The count over the list: how many loaders are in use, of all, "in order". */
export function loaderCount (rows: readonly Pick<LoadOrderRow, 'id' | 'gap' | 'mode'>[]): string {
  const loaders = rows.filter(isLoader)
  return `${String(loaders.filter((row) => row.mode !== 'off').length)} of ${String(loaders.length)} on, in order`
}

/** The ids of the rows of `recommended` that `rows` draws, in the recommended order: the rows the browser itself recommends an order for, as far as this table holds them. A place held for a record type no source gathers is none. */
export const recommendedRowsOf = (rows: readonly Pick<LoadOrderRow, 'id' | 'gap'>[], recommended: readonly string[]): readonly string[] =>
  recommended.filter((id) => rows.some((row) => row.id === id && row.gap === undefined))

/** Whether the person's order of the rows the browser recommends an order for differs from the recommended one. A row the person added, and a mode, are no part of the order. */
export function leavesRecommendedOrder (rows: readonly Pick<LoadOrderRow, 'id' | 'gap'>[], recommended: readonly string[]): boolean {
  const wanted = recommendedRowsOf(rows, recommended)
  return rows.filter((row) => wanted.includes(row.id)).map((row) => row.id).join(' ') !== wanted.join(' ')
}

/** The rows a surface summarises: Settings reads these from main, the Loading view from the registry. */
export interface SummaryRow extends LoadRow {
  readonly name: string
  /** Set by main when the row reads through a node on this computer, from what its integration declares. */
  readonly reachesNode?: true
}

/** The sources in use, in the person's order, as one line: a row that is Off is left out and one set to Ask says it asks first. */
export function loadOrderSummary (rows: readonly SummaryRow[]): string {
  return rows
    .filter((row) => row.mode !== 'off')
    .map((row) => row.mode === 'ask' ? `${row.name} (asks first)` : row.name)
    .join(', then ')
}

/**
 * Whether the settings of the node Orivon runs apply: a row that reads through a node on this computer stands in the person's order and is not Off. Which rows reach a node
 * is main's word, from what each row's integration declares; no row's id or integration is named here. No such row (the package is removed, or its row is not in the registry
 * yet) means no node is read.
 */
export const ipfsNodeInUse = (rows: ReadonlyArray<Pick<SummaryRow, 'mode' | 'reachesNode'>>): boolean =>
  rows.some((row) => row.reachesNode === true && row.mode !== 'off')

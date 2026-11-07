// What the Web3sites lists decide, apart from the page they are drawn on: the rows main lists for a site, which list a
// site belongs in, their order, and the words a row, its tunnel and its stored files are told in.
import { BUILTIN_ADDRESSES } from '../../../../protocols/builtin.js'
import type { ThirdPartyTunnelView } from '../../../../main/permissions/site-info.js'
import type { BudgetRow } from '../../../../main/standards/budget-rows.js'
import { installedTunnelLabel } from '../../shared/tunnel-words.js'
import { shortVersion } from '../../shared/version-words.js'

export interface SiteRow {
  readonly origin: string
  /** The name the site gives itself; its address when it gives none. */
  readonly appName: string
  /** The address as the address bar shows it. */
  readonly display: string
  /** The icon history remembers for the site, as a data URL. */
  readonly icon: string | null
  /** The bundle kept on this computer, or null when the site is loaded from the network. */
  readonly keptOffline: { readonly version: string, readonly pinnedAt: number } | null
  /** One row per capability the site declares or holds, each with the switch that moves it. */
  readonly capabilityRows: ReadonlyArray<CapabilityRow>
  readonly pickedPathRows: ReadonlyArray<{ readonly pickId: string, readonly kind: string, readonly warning: boolean, readonly message: string }>
  readonly deviceRows: ReadonlyArray<{ readonly key: string, readonly label: string }>
  /** The metered groups the site holds, each with today's use against its daily budget and a box to change it. Absent from an older answer. */
  readonly budgets?: readonly BudgetRow[]
  /** The kinds of link the person chose this site to open (`magnet`), each shown with a switch that takes it back. */
  readonly linkSchemes: readonly string[]
  readonly storage: { readonly filesBytes: number, readonly codeBytes: number }
  /** The choice of the tunnel the site's traffic goes through: what its route is doing, which tunnel it uses, and why a tunnel cannot be chosen now. */
  readonly route: {
    readonly state: RouteView
    readonly via: SiteTunnel | null
    readonly blocked: Readonly<Partial<Record<SiteTunnel, 'no-proxy' | 'no-integration' | 'not-cached' | 'nym-off'>>>
    readonly unreadable?: boolean
    /** The tunnel integration that is active, which the choice lists as a third tunnel; absent while none is. */
    readonly integration?: ThirdPartyTunnelView
  }
}

export interface CapabilityRow {
  readonly capability: string
  readonly on: boolean
  /** False for an off row that cannot be turned on from here: the site is not open, so its manifest cannot bound a grant. */
  readonly canTurnOn: boolean
  readonly warning: boolean
  readonly message: string
  /** What turning the row on would grant, sent back so main can tell the manifest moved since the row was drawn. */
  readonly patterns: readonly string[]
}

export type RouteView = 'off' | 'no-proxy' | 'idle' | 'ok' | 'down'

/** A tunnel a site can be sent through. */
export type SiteTunnel = 'nym' | 'socks5' | 'integration'

export type IdentityStorage = 'keychain' | 'session-only' | 'not-started'

export type SiteList = 'kept' | 'permissions'

/** An integration or an extension the site added to the browser, as main words it. */
export interface ProvidedItem {
  readonly id: string
  readonly name: string
  /** The kind in the words a person reads: "Web3 Score", "extension". */
  readonly typeWords: string
}

/** What main says of a site's data when its panel opens. */
export interface SiteDataStatus {
  /** What keeps the site in use: a page of it, a copy of its storage, or only a worker; null when nothing does. */
  readonly busy: 'open' | 'copying' | 'background' | null
  readonly filesFolder: 'exists' | 'none'
  readonly private: boolean
  /** The integrations the site added to the browser: Delete lists each, and takes away the ones the person ticks. Absent from an older answer. */
  readonly providedIntegrations?: readonly ProvidedItem[]
  /** The extensions the site carried and the person added: listed and ticked the same way. Absent from an older answer. */
  readonly providedExtensions?: readonly ProvidedItem[]
  /** The libraries the site added: no item of their own, they go with the last of its integrations. The question names them, and the Delete releases only the ones it named. Absent from an older answer. */
  readonly libraries?: readonly LibraryItem[]
  /** How many rows of installed.json and records of grants.json this version of Orivon cannot read are kept for the site: the question lists them, ticked, and a Delete that leaves them ticked sets them aside with a copy. Absent from an older answer. */
  readonly keptRecords?: number
  /** How many of `keptRecords` are rows of installed.json. Absent from an older answer. */
  readonly keptRows?: number
  /** The other sites a record kept for this one names too: setting it aside ends what their integrations were given as well. Absent from an older answer. */
  readonly alsoFor?: readonly string[]
}

/** A library the site added to the browser, as the Delete question names it. */
export interface LibraryItem {
  readonly id: string
  readonly name: string
}

/** One row of the Delete question: an item the site added to the browser, which stays unless the person ticks it. */
export interface DeleteItem extends ProvidedItem {
  readonly kind: 'integration' | 'extension' | 'kept'
}

/** The id of the row of the Delete question that stands for the records of the site this version cannot read. */
export const KEPT_RECORDS_ID = 'kept-records'

/** What main answers to an export. */
export type ExportReply =
  | { readonly ok: true, readonly fileName: string, readonly leftOut?: string }
  | { readonly ok: false, readonly reason: string }

/** What main answers to an import of an export or a folder. */
export type ImportReply =
  | { readonly ok: true, readonly kind: 'folder', readonly imported: { readonly files: number, readonly bytes: number }, readonly source: string }
  | {
    readonly ok: true
    readonly kind: 'archive'
    readonly imported: { readonly files: number, readonly bytes: number }
    readonly source: string
    readonly storage: string
    readonly permissions: number
    readonly notes: readonly string[]
    readonly notUnderstood: number
  }
  | { readonly ok: false, readonly reason: string, readonly detail?: unknown, readonly size?: unknown }

/** What an import left to read: the lines under the buttons, and whether the site can be opened from here. */
export interface ImportOutcome {
  readonly lines: readonly string[]
  readonly offerOpen: boolean
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** The site as a person reads it: `https://` is the expected case and is left off, any other scheme stays. */
export function domainOf (site: Pick<SiteRow, 'display'>): string {
  return site.display.startsWith('https://') ? site.display.slice('https://'.length) : site.display
}

/** A name that is one token shaped like an address (`uniswap.eth`, `https://x`, `127.0.0.1`) would pass for another site's domain on a row that names the permissions a site holds. */
const ADDRESS_SHAPED = /^[a-z][a-z0-9+.-]*:\/\/|^\S+\.\S+$/i
/** A scheme, or a dot between a word and a letter, anywhere in the name: `uniswap.eth (official)` is an address with words around it. A version number (`Wallet 2.0`) has no letter after its dot. */
const ADDRESS_INSIDE = /[a-z][a-z0-9+.-]*:\/\/|[\p{L}\p{N}-]\.\p{L}/iu

/** The name as an address is read: look-alike dots (U+FF0E, U+2024) folded to the dot, and the ideographic full stops (U+3002, U+FF61) written as one. */
const foldedName = (name: string): string => name.normalize('NFKC').replace(/[。｡]/g, '.').replace(/[\p{Default_Ignorable_Code_Point}\p{M}]/gu, '')

/** The name the site gives itself, or its domain when it gives none or gives one with an address in it. */
export function nameOf (site: Pick<SiteRow, 'appName' | 'origin' | 'display'>): string {
  const name = site.appName.trim()
  const folded = foldedName(name)
  const unnamed = name === '' || ADDRESS_SHAPED.test(folded) || ADDRESS_INSIDE.test(folded) || name === site.origin || name === site.display || name === BUILTIN_ADDRESSES.displayOrigin(site.origin)
  return unnamed ? domainOf(site) : name
}

export function isKept (site: Pick<SiteRow, 'keptOffline'>): boolean {
  return site.keptOffline !== null
}

/** By name, then by address. */
export function sortSites (sites: readonly SiteRow[]): SiteRow[] {
  return [...sites].sort((a, b) => collator.compare(nameOf(a), nameOf(b)) || collator.compare(a.display, b.display))
}

/** The list a site is drawn in. */
export function listOf (site: Pick<SiteRow, 'keptOffline'>): SiteList {
  return isKept(site) ? 'kept' : 'permissions'
}

/** The sites whose bundle is kept on this computer, and the others, each in order. */
export function groupSites (sites: readonly SiteRow[]): Record<SiteList, SiteRow[]> {
  const sorted = sortSites(sites)
  return { kept: sorted.filter(isKept), permissions: sorted.filter((site) => !isKept(site)) }
}

/** The switches that are on: what the site may do now. */
export function permissionCount (site: SiteRow): number {
  return site.capabilityRows.filter((row) => row.on).length + site.pickedPathRows.length + site.deviceRows.length + site.linkSchemes.length
}

function permissionWords (count: number): string {
  if (count === 0) return 'No permissions'
  return count === 1 ? '1 permission' : `${String(count)} permissions`
}

/** `3 permissions · Version 1.4.0` for a site kept offline, `3 permissions` for the rest: the count comes first, so nothing a site says can be read ahead of it. */
export function summaryWords (site: SiteRow): string {
  const permissions = permissionWords(permissionCount(site))
  return site.keptOffline === null ? permissions : `${permissions} · Version ${shortVersion(site.keptOffline.version)}`
}

/** `Kept offline since 21 October 2026, version 1.4.0.`; without the date when none was recorded. */
export function keptWords (kept: NonNullable<SiteRow['keptOffline']>): string {
  const version = shortVersion(kept.version)
  if (!(kept.pinnedAt > 0)) return `Kept offline, version ${version}.`
  const since = new Date(kept.pinnedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  return `Kept offline since ${since}, version ${version}.`
}

const KIB = 1024

/** A size a person reads: bytes up to a kilobyte, then one decimal. */
export function sizeWords (bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} bytes`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / KIB
  let unit = 0
  // Judged on the figure as it will be written, so a size just under a unit reads "1.0 MB", not "1024 KB".
  while (unit < units.length - 1 && Number(value.toFixed(value < 10 ? 1 : 0)) >= KIB) {
    value /= KIB
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] ?? 'GB'}`
}

/** What a site stores, and for a site kept offline how much of that is its own files. */
export function storedWords (site: Pick<SiteRow, 'storage' | 'keptOffline'>): string {
  const files = `Keeps ${sizeWords(site.storage.filesBytes)} of files.`
  return site.keptOffline === null ? files : `${files} ${sizeWords(site.storage.codeBytes)} of its own files are kept offline.`
}

/** How a sentence names the tunnel a site goes through, capitalised or not. */
function tunnelName (route: SiteRow['route'], tunnel: SiteTunnel, capital: boolean): string {
  const name = tunnel === 'nym' ? 'Nym' : tunnel === 'socks5' ? 'your proxy' : route.integration?.name ?? 'the tunnel you installed'
  return capital ? `${name.charAt(0).toUpperCase()}${name.slice(1)}` : name
}

/** Why a tunnel cannot be chosen for a site now, in words about the person's situation. */
const BLOCKED_WORDS = {
  'no-proxy': 'Your proxy has no address yet: set one under Tunnels.',
  'no-integration': 'No tunnel you installed is switched on: switch one on under Integrations.',
  'not-cached': 'Only a Web3site Orivon holds on this computer can be sent through a tunnel.',
  'nym-off': 'Nym is switched off: switch it on under Tunnels.'
} as const

/** What the choice of a site's tunnel says under its label, about the person's situation rather than the program's. */
export function routeWords (route: SiteRow['route']): string {
  if (route.unreadable === true) return 'Orivon could not read which Web3sites you sent through a tunnel, so every Web3site goes through your default tunnel, or through Nym when that has no address. Mend or remove routes.json in your profile folder and restart Orivon to choose again.'
  if (route.state === 'off' || route.via === null) {
    const why = [...new Set(Object.values(route.blocked))].map((reason) => BLOCKED_WORDS[reason])
    return ['Off: this Web3site connects as you do.', ...why].join(' ')
  }
  const tunnel = tunnelName(route, route.via, false)
  const name = tunnelName(route, route.via, true)
  if (route.state === 'no-proxy') return `${name} has no address, so this Web3site's traffic is stopped, not sent directly. Set one under Tunnels.`
  if (route.state === 'down') return `${name} is not answering. This Web3site's traffic is stopped, not sent directly.`
  return `Everything this Web3site sends leaves through ${tunnel}, and what the tunnel cannot carry is refused. Its updates are not checked while this is on.`
}

/** The options of the choice: what each says, and why it cannot be picked now. */
export function routeOptions (route: SiteRow['route']): ReadonlyArray<{ readonly value: '' | SiteTunnel, readonly label: string, readonly disabled: boolean }> {
  return [
    { value: '', label: 'Off', disabled: false },
    { value: 'nym', label: 'Nym', disabled: route.via !== 'nym' && route.blocked.nym !== undefined },
    { value: 'socks5', label: 'Your proxy', disabled: route.via !== 'socks5' && route.blocked.socks5 !== undefined },
    ...(route.integration === undefined ? [] : [{ value: 'integration' as const, label: installedTunnelLabel(route.integration), disabled: route.via !== 'integration' && route.blocked.integration !== undefined }])
  ]
}

/** Why an off switch cannot be turned on from this page. */
export const OPEN_SITE_FIRST = 'Open the site once to turn this on again.'

/** What a row says when its switch could not be moved, by the way the person moved it. */
export function capabilityFailure (on: boolean): string {
  return on
    ? 'Orivon could not turn that on. The Web3site may have changed what it asks for: look at the row and try again.'
    : 'Orivon could not turn that off. Try again.'
}

/** Why Delete waits while a page or a copy of the site's storage holds it. */
export function dataBusyWords (busy: SiteDataStatus['busy']): string | undefined {
  if (busy === 'open') return 'Close this site\'s tabs to import or delete its data.'
  return busy === 'copying' ? 'Orivon is copying this site\'s data. Try again when it has finished.' : undefined
}

const keptCount = (status: SiteDataStatus | undefined): number => status?.keptRecords ?? 0

/** The integrations and extensions the site added to the browser, in the order the Delete question lists them, and the records of the site this version cannot read after them. */
export function deleteItems (status: SiteDataStatus | undefined): readonly DeleteItem[] {
  const records = keptCount(status)
  return [
    ...(status?.providedIntegrations ?? []).map((item): DeleteItem => ({ ...item, kind: 'integration' })),
    ...(status?.providedExtensions ?? []).map((item): DeleteItem => ({ ...item, kind: 'extension' })),
    ...(records === 0 ? [] : [{ id: KEPT_RECORDS_ID, name: `${String(records)} ${records === 1 ? 'record' : 'records'} this version of Orivon cannot read`, typeWords: 'set aside, a copy kept', kind: 'kept' as const }])
  ]
}

/** What an armed Delete has ticked at first: the records this version cannot read, which go unless the person unticks them, since a kept record counts as an integration of its site. */
export function firstTicked (status: SiteDataStatus | undefined): ReadonlySet<string> {
  return new Set(keptCount(status) === 0 ? [] : [KEPT_RECORDS_ID])
}

/** Whether an armed Delete has something to read: an integration, an extension or a kept record to tick, or a library that goes with the site. */
export function hasDeleteQuestion (status: SiteDataStatus | undefined): boolean {
  return deleteItems(status).length > 0 || (status?.libraries ?? []).length > 0
}

/** The line over the rows of an armed Delete of a site that added something to the browser, or undefined when it added nothing. */
export function armedDeleteWords (site: Pick<SiteRow, 'display'>, status: SiteDataStatus | undefined): string | undefined {
  const added = deleteItems(status).some((item) => item.kind !== 'kept')
  if (added) return `Press again to delete. The integrations and extensions ${domainOf(site)} added to your browser stay there unless you tick them:`
  if (keptCount(status) > 0) return `Press again to delete. ${domainOf(site)} has records this version of Orivon cannot read, which hold integrations of it:`
  const libraries = status?.libraries ?? []
  return libraries.length === 0 ? undefined : `Press again to delete. The libraries ${domainOf(site)} added to your browser go with it: ${libraries.map((library) => library.name).join(', ')}.`
}

/** The file or files the records of the site this version cannot read are in, as the question says which a copy is kept of. */
function keptFilesWords (status: SiteDataStatus | undefined): string {
  const rows = status?.keptRows ?? 0
  const grants = keptCount(status) - rows
  return rows > 0 && grants > 0 ? 'grants.json and installed.json' : rows > 0 ? 'installed.json' : 'grants.json'
}

/** The line under the rows of an armed Delete that says what happens to the records of the site this version cannot read, or undefined when it has none. */
export function keptRecordsWords (site: Pick<SiteRow, 'display'>, status: SiteDataStatus | undefined, ticked: ReadonlySet<string> | undefined): string | undefined {
  const records = keptCount(status)
  if (records === 0) return undefined
  const them = records === 1 ? 'it' : 'them'
  if (ticked?.has(KEPT_RECORDS_ID) !== true) return `${records === 1 ? 'It stays' : 'They stay'} as written, and so do the integrations ${records === 1 ? 'it holds' : 'they hold'}, what they were given, and the libraries and files of ${domainOf(site)}.`
  return `Orivon copies ${keptFilesWords(status)} first, then sets ${them} aside and takes back what the integrations ${records === 1 ? 'it holds were' : 'they hold were'} given (their grants, their use of an Account and the choice to run them for ${domainOf(site)}).${alsoWords(status?.alsoFor ?? [])}`
}

/** The other sites a record kept for this one names, as a clause that says setting it aside takes it from them too; empty when it names none. */
function alsoWords (others: readonly string[]): string {
  if (others.length === 0) return ''
  return ` A record kept for this site also names ${others.join(', ')}: setting it aside takes it from ${others.length === 1 ? 'that site' : 'those sites'} too, and ends what the integrations it holds there were given.`
}

/** Whether the libraries of the site go with this Delete: no integration of it stays, which is so once every integration listed is ticked, or when it listed none, and the records of it this version cannot read that hold it are set aside. */
function librariesGo (status: SiteDataStatus | undefined, ticked: ReadonlySet<string> | undefined): boolean {
  const listed = deleteItems(status).filter((item) => item.kind === 'integration')
  return listed.every((item) => ticked?.has(item.id) === true) && (keptCount(status) === 0 || ticked?.has(KEPT_RECORDS_ID) === true)
}

/** The line under the rows of an armed Delete that says whether the libraries of the site go with it, or undefined when it added none or has no rows to tick. */
export function libraryWords (site: Pick<SiteRow, 'display'>, status: SiteDataStatus | undefined, ticked: ReadonlySet<string> | undefined): string | undefined {
  const libraries = status?.libraries ?? []
  if (libraries.length === 0 || deleteItems(status).length === 0) return undefined
  const names = libraries.map((library) => library.name).join(', ')
  if (librariesGo(status, ticked)) return `Its libraries go too, since no integration of ${domainOf(site)} stays: ${names}.`
  const integrationsStay = !deleteItems(status).filter((item) => item.kind === 'integration').every((item) => ticked?.has(item.id) === true)
  return integrationsStay ? `Its libraries stay while an integration of ${domainOf(site)} stays: ${names}.` : `Its libraries stay while the records of ${domainOf(site)} that this version cannot read stay: ${names}.`
}

/**
 * The ids of `ticked` that are still items of the site, split by kind as main's request takes them, the ids of the libraries it showed when they go,
 * and the names of what goes: the items, and the libraries of the site when no integration of it stays (every one listed was ticked, or it listed
 * none), since a library goes with the last integration of its site.
 */
export function removalOf (status: SiteDataStatus | undefined, ticked: ReadonlySet<string> | undefined): { readonly integrations: string[], readonly extensions: string[], readonly libraries: string[], readonly keptRecords: boolean, readonly names: string[] } {
  const items = deleteItems(status)
  const chosen = items.filter((item) => ticked?.has(item.id) === true)
  const integrations = chosen.filter((item) => item.kind === 'integration')
  const extensions = chosen.filter((item) => item.kind === 'extension')
  const kept = chosen.filter((item) => item.kind === 'kept')
  const libraries = librariesGo(status, ticked) ? status?.libraries ?? [] : []
  return {
    integrations: integrations.map((item) => item.id),
    extensions: extensions.map((item) => item.id),
    libraries: libraries.map((library) => library.id),
    keptRecords: kept.length > 0,
    names: [...integrations.map((item) => item.name), ...libraries.map((library) => library.name), ...extensions.map((item) => item.name), ...kept.map((item) => `${item.name}, set aside`)]
  }
}

/** The line at the top of a list after a site's data was deleted, and the names of what was removed from the browser with it. */
export function deletedWords (site: Pick<SiteRow, 'display'>, removed: readonly string[] = []): string {
  const base = `Deleted ${domainOf(site)}: its files, browser storage, permissions and offline copy.`
  return removed.length === 0 ? base : `${base} Removed from your browser too: ${removed.join(', ')}.`
}

/**
 * What a delete that did not finish says. `failed` names the parts a second delete can retry, `later` is what main says of the ones it does not
 * (each a whole sentence: what stayed and what can be done), so the words of the latter are never copied here.
 */
export function deleteFailureWords (failed: readonly string[], later: readonly string[] = []): string {
  if (failed.length === 0 && later.length === 0) return 'Orivon could not delete everything: Orivon did not answer. Try again.'
  if (failed.length === 0) return `Orivon deleted the site. ${later.join(' ')}`
  return [`Orivon could not delete everything: ${failed.join(', ')}. Try again.`, ...later].join(' ')
}

/** The line at the top of a list for a site whose delete did not finish and which has left the list all the same: it cannot be tried again from there. */
export function deletedWithFailuresWords (site: Pick<SiteRow, 'display'>, failed: readonly string[], later: readonly string[] = []): string {
  const rest = failed.length === 0 ? [] : [`Orivon could not remove: ${failed.join(', ')}.`]
  return [`Deleted ${domainOf(site)}, but not everything.`, ...rest, ...later].join(' ')
}

/** What a delete that main refused before it removed anything says, with the reason main gave. */
export function refusedWords (reason: string): string {
  return `Orivon did not delete anything: ${reason}.`
}

/** What the folder button says when the folder did not open. */
export function openFolderFailureWords (reason: string | undefined): string {
  return `Orivon could not open the folder: ${reason ?? 'Orivon did not answer'}.`
}

/** Why the folder cannot be opened now, or undefined when it can: a site that holds no files and may not keep any. */
export function noFolderWords (site: Pick<SiteRow, 'capabilityRows'>, status: SiteDataStatus | undefined): string | undefined {
  if (status === undefined) return undefined
  if (status.private) return 'A private window deletes its files when it closes'
  const mayKeepFiles = site.capabilityRows.some((row) => row.capability === 'fs' && row.on)
  return status.filesFolder === 'none' && !mayKeepFiles ? 'This site keeps no files' : undefined
}

const STORAGE_LEFT_OUT: Readonly<Record<string, string>> = {
  open: 'Browser storage was left out because the site is open; close its tabs and export again to include it.',
  background: 'Browser storage was left out because the site is still running in the background; export again in a minute to include it.',
  'shared-storage': 'Browser storage was left out: this site shares the browser\'s storage.',
  'too-large': 'Browser storage was left out because it is too large to include.'
}

/** The line after an export: where it went, what is in it, and why browser storage is not when it is not. */
export function exportedWords (reply: Extract<ExportReply, { ok: true }>): string {
  if (reply.leftOut === undefined) return `Exported to ${reply.fileName}: its files, browser storage and permissions.`
  return `Exported to ${reply.fileName}: its files and permissions. ${STORAGE_LEFT_OUT[reply.leftOut] ?? 'Browser storage was left out.'}`
}

/** What an export that did not finish says, or undefined when the person cancelled and nothing is to be said. */
export function exportFailureWords (reason: string | undefined): string | undefined {
  if (reason === 'cancelled') return undefined
  if (reason === 'too-large') return 'Not exported: this site keeps more than 1 GB. Use Open folder to copy its files.'
  if (reason === 'private') return 'Not available in a private window'
  return 'Orivon could not export this site. Try again.'
}

/** Why Export cannot be pressed now, or undefined when it can. */
export function noExportWords (status: SiteDataStatus | undefined): string | undefined {
  return status?.private === true ? 'Not available in a private window' : undefined
}

/** Why Import cannot be pressed now, or undefined when it can: a private window deletes what it keeps when it closes. */
export function noImportWords (status: SiteDataStatus | undefined): string | undefined {
  return status?.private === true ? 'Not available in a private window' : undefined
}

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`

/** "a", "a and b", "a, b and c". */
function listWords (items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`
}

/** What came in, and what the person is left to do, after an import. */
export function importedWords (reply: Extract<ImportReply, { ok: true }>): ImportOutcome {
  if (reply.kind === 'folder') {
    return { lines: [`Imported ${plural(reply.imported.files, 'file', 'files')} (${sizeWords(reply.imported.bytes)}) from ${reply.source}. Browser storage from another app is not imported.`], offerOpen: false }
  }
  const came = ['its files', ...(reply.storage === 'imported' ? ['browser storage'] : []), ...(reply.permissions > 0 ? [plural(reply.permissions, 'permission', 'permissions')] : [])]
  const lines = [`Imported ${listWords(came)} from ${reply.source}.`]
  if (reply.storage === 'not-in-export') lines.push('Browser storage was not in this export.')
  if (reply.storage === 'busy') lines.push('Its browser storage was not imported because the site was opened meanwhile. Close its tabs and import again.')
  if (reply.storage === 'failed') lines.push('Its browser storage could not be imported. Its files were.')
  if (reply.notUnderstood > 0) lines.push(reply.notUnderstood === 1 ? '1 part of this export needs a newer Orivon and was not imported.' : `${String(reply.notUnderstood)} parts of this export need a newer Orivon and were not imported.`)
  if (reply.notes.includes('permissions-not-registered')) lines.push('Its permissions were not given back: open the site once, then import again to be asked.')
  const offerOpen = reply.notes.includes('kept-offline')
  if (offerOpen) lines.push('It was kept offline where it was exported. Open it to keep it offline here.')
  return { lines, offerOpen }
}

/** What an import that did not finish says, or undefined when the person cancelled and nothing is to be said. `domain` is the site's row. */
export function importFailureWords (reply: Extract<ImportReply, { ok: false }> | undefined, domain = ''): string | undefined {
  const detail = typeof reply?.detail === 'string' ? reply.detail : ''
  switch (reply?.reason) {
    case 'cancelled': return undefined
    case 'private': return 'Not available in a private window'
    case 'no-files': return 'This site does not keep files'
    case 'open': return 'Close this site\'s tabs first.'
    case 'background': return 'This site is still running in the background. Try again in a minute.'
    case 'copying': return 'Orivon is copying this site\'s data. Try again when it has finished.'
    case 'link': return `This folder holds a link to somewhere else (${detail}), which Orivon does not import.`
    case 'special': return `This folder holds something that is not a plain file (${detail}), which Orivon does not import.`
    case 'name': return `This folder or export holds a name this computer cannot keep (${detail}).`
    case 'too-many':
    case 'too-large': return 'This folder holds more than 50 000 files or more than 1 GB.'
    case 'quota':
      return typeof reply.detail === 'number' && typeof reply.size === 'number'
        ? `This site keeps no more than ${sizeWords(reply.detail)}; the import holds ${sizeWords(reply.size)}.`
        : 'This import holds more than this site is allowed to keep.'
    case 'other-origin': return `This export is from ${detail.replace(/^https:\/\//, '')}, not ${domain}. Import it from that site's row.`
    case 'not-export': return 'This is not an export made by Orivon.'
    case 'newer': return 'This export was made by a newer Orivon and cannot be read here.'
    case 'damaged': return `This export is damaged: ${detail === '' ? 'it cannot be read' : detail.replace(/\.$/, '')}.`
    default: return 'Orivon could not import this. Try again.'
  }
}

/** The key a site's metered group is held under in the part: the site, the module's code and the group. */
export const budgetKey = (origin: string, row: Pick<BudgetRow, 'code' | 'group'>): string => `${origin}|${row.code}|${row.group}`

/** What the section says when a limit could not be set. */
export const BUDGET_REFUSED = 'That limit could not be set. The site may no longer hold the permission, or the number is out of bounds.'

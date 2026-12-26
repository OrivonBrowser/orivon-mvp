// What the page works out from the registry's rows, with no DOM: the counts in the index, the groups of a type, where
// a dropped or nudged row lands, and the words said for it. Everything the views decide that a test can pin is here.
import { recordTypeName } from '../../../protocols/resolution/record-type-words.js'
import type { NodeKind } from '../../../standards/module-format.js'
import type { FoundCarrier, IntegrationGroup, IntegrationRow, IntegrationType, RowHealth, RowPending, ServingRow, Snapshot } from './types.js'

/** A row, told apart from the others of its integration by its key. */
export const rowKey = (row: Pick<IntegrationRow, 'id' | 'key'>): string => `${row.id}\n${row.key}`

/** `snapshot` with the icon main vetted for each installed integration set on every one of its rows, and on the rows a private window leaves out, so a view reads it beside the mark a built-in names. */
export function withIcons (snapshot: Snapshot): Snapshot {
  const icons = snapshot.icons
  if (icons === undefined) return snapshot
  const worn = (row: IntegrationRow): IntegrationRow => {
    const iconUrl = row.builtIn || !Object.hasOwn(icons, row.id) ? undefined : icons[row.id]
    return iconUrl === undefined ? row : { ...row, iconUrl }
  }
  return { ...snapshot, rows: snapshot.rows.map(worn), ...(snapshot.leftOut === undefined ? {} : { leftOut: snapshot.leftOut.map(worn) }) }
}

/**
 * A row as one group draws it. A row listed under a key it serves is drawn again there, so what names its elements for the
 * keyboard and for a drag adds the group's key; under its own key the place is the row's key.
 */
export const placeKey = (row: Pick<IntegrationRow, 'id' | 'key'>, group: Pick<IntegrationGroup, 'key'>): string =>
  group.key === row.key ? rowKey(row) : `${rowKey(row)}\n@${group.key}`

/**
 * What a row's element is made from, but its mark (a verdict that lands is drawn on the element the row already has). Two rows
 * of one signature draw the same nodes, so a draw main announced keeps the first one's. `siblings` are the group's rows in order:
 * the grip and the menu of a row know where it stands among them. `armed` is whether the row's Remove waits for its second press.
 */
export function rowSignature (row: IntegrationRow, group: IntegrationGroup, siblings: readonly IntegrationRow[], served: boolean, isPrivate: boolean, armed: boolean): string {
  const { mark: _mark, ...shown } = row
  return JSON.stringify([shown, group, siblings.findIndex((each) => each.id === row.id), siblings.length, served, isPrivate, armed])
}

/**
 * What `snapshot` says apart from the marks its rows wear. Two reads that give the same string differ only in verdicts that landed,
 * which a view can draw where its nodes stand (`TypeView.remark`), so the page draws nothing again for them.
 */
export function shownWithoutMarks (snapshot: Snapshot): string {
  return JSON.stringify({ ...snapshot, rows: snapshot.rows.map(({ mark: _mark, ...row }) => row) })
}

/** The integrations of a type: one for each id, however many keys it answers. The engine row of a group of name resolvers is the browser's own networking, not an integration. */
export function countOf (snapshot: Snapshot, type: IntegrationType): number {
  return new Set(snapshot.rows.filter((row) => row.type === type && row.engine !== true).map((row) => row.id)).size
}

/** The groups of a type, in the order main listed them. */
export function groupsOf (snapshot: Snapshot, type: IntegrationType): readonly IntegrationGroup[] {
  return snapshot.groups.filter((group) => group.type === type)
}

/** The words over the groups of one kind of node, in the casing of the page's other headings. */
export const NODE_KIND_HEADINGS: Readonly<Record<NodeKind, string>> = {
  price: 'Price nodes',
  network: 'Network nodes',
  chain: 'Chain nodes',
  model: 'AI models',
  other: 'Other nodes'
}

/** Groups a list draws together: under a heading when they are of one kind of node, under none for a type that has no kinds. */
export interface GroupRun {
  readonly heading: string | null
  readonly groups: readonly IntegrationGroup[]
}

/** `groups`, as main ordered them, in runs of one kind of node: a group that names no kind joins the run before it that names none. */
export function runsOf (groups: readonly IntegrationGroup[]): readonly GroupRun[] {
  const runs: Array<{ heading: string | null, groups: IntegrationGroup[] }> = []
  for (const group of groups) {
    const heading = group.nodeKind === undefined ? null : NODE_KIND_HEADINGS[group.nodeKind]
    const last = runs.at(-1)
    if (last?.heading === heading) last.groups.push(group)
    else runs.push({ heading, groups: [group] })
  }
  return runs
}

/** A data-gathering row as the load order reads it: a source, or the place of a record type no source gathers yet. */
export type LoadSource = IntegrationRow & { readonly placeholder?: true }

/**
 * Every place of the load order the page holds, for the functions that read the table: the sources, and each place main
 * keeps for a record type (`gaps`) as the placeholder it is. Which of those the table draws is for `loadSlotsOf` to say.
 */
export function loadSources (snapshot: Snapshot): LoadSource[] {
  const places = snapshot.gaps.map((gap): LoadSource => ({
    id: gap.id,
    key: gap.key,
    type: 'data-gathering',
    name: recordTypeName(gap.key),
    builtIn: true,
    state: 'off',
    order: gap.order,
    isDefault: false,
    health: { status: 'off' },
    privateWindows: true,
    placeholder: true,
    ...(gap.icon === undefined ? {} : { icon: gap.icon })
  }))
  return [...snapshot.rows, ...places]
}

/** The rows each group has listed as serving it, by `groupKeyOf`, in the order drawn. */
export type ServedLists = ReadonlyMap<string, readonly ServingRow[]>

export const groupKeyOf = (group: Pick<IntegrationGroup, 'type' | 'key'>): string => `${group.type}\n${group.key}`

/**
 * `snapshot` with each group still listing a row it listed in `listed` that is switched off now: main lists only the rows that
 * serve, so a served copy switched off would leave its group under the person's hand. It stays, in its place among the others, drawn
 * as an off row, until the page is drawn from scratch with no `listed`. A row the registry no longer holds, or that is not off, is
 * dropped. Gives back the lists to pass the next time.
 */
export function keepServed (snapshot: Snapshot, listed: ServedLists): { readonly snapshot: Snapshot, readonly listed: ServedLists } {
  const held = new Map(snapshot.rows.map((row) => [rowKey(row), row]))
  const orderOf = (served: ServingRow): number => held.get(rowKey(served))?.order ?? Number.MAX_SAFE_INTEGER
  const next = new Map<string, readonly ServingRow[]>()
  const groups = snapshot.groups.map((group) => {
    const key = groupKeyOf(group)
    const before = listed.get(key) ?? []
    const serving = new Set(group.servedBy.map(rowKey))
    const stays = before.filter((served) => !serving.has(rowKey(served)) && held.get(rowKey(served))?.state === 'off')
    const servedBy = stays.length === 0 ? group.servedBy : mergeStays(group.servedBy, stays, orderOf, before.map(rowKey))
    next.set(key, servedBy)
    return servedBy === group.servedBy ? group : { ...group, servedBy }
  })
  return { snapshot: { ...snapshot, groups }, listed: next }
}

/**
 * `stays` placed among `serving` by the person's order. The rows that serve keep main's order among themselves; an off row sits
 * where its order puts it, and ahead of a row of an equal order that it was listed before (`before`, the keys as last listed): the
 * order counts within a key, so the rows of two keys often tie.
 */
function mergeStays (serving: readonly ServingRow[], stays: readonly ServingRow[], orderOf: (served: ServingRow) => number, before: readonly string[]): ServingRow[] {
  const wasAt = (served: ServingRow): number => {
    const at = before.indexOf(rowKey(served))
    return at === -1 ? Number.MAX_SAFE_INTEGER : at
  }
  const goesBefore = (stay: ServingRow, served: ServingRow): boolean => (orderOf(stay) - orderOf(served) || wasAt(stay) - wasAt(served)) < 0
  const merged = [...serving]
  for (const stay of [...stays].sort((a, b) => orderOf(a) - orderOf(b) || wasAt(a) - wasAt(b))) {
    const at = merged.findIndex((served) => goesBefore(stay, served))
    merged.splice(at === -1 ? merged.length : at, 0, stay)
  }
  return merged
}

/** The rows of one group, in the person's order. */
export function rowsOf (snapshot: Snapshot, group: Pick<IntegrationGroup, 'type' | 'key'>): IntegrationRow[] {
  return snapshot.rows.filter((row) => row.type === group.type && row.key === group.key).sort((a, b) => a.order - b.order)
}

/** The rows, stored under another key, that serve a group, in the order main listed them. A row the page no longer holds is left out. */
export function servedRowsOf (snapshot: Snapshot, group: Pick<IntegrationGroup, 'servedBy'>): IntegrationRow[] {
  return group.servedBy.flatMap((served) => snapshot.rows.filter((row) => row.id === served.id && row.key === served.key))
}

/**
 * Where a row dropped at `index` of the list as it stands (counted with the dragged row still in it) lands once it is
 * lifted out: the registry counts a move among the other rows.
 */
export function dropIndex (rows: readonly IntegrationRow[], id: string, index: number): number {
  const from = rows.findIndex((row) => row.id === id)
  return from !== -1 && index > from ? index - 1 : index
}

/** The place a row nudged by `delta` lands, or null at the end of the list or for a row that is not in it. */
export function nudgedIndex (rows: readonly IntegrationRow[], id: string, delta: -1 | 1): number | null {
  const from = rows.findIndex((row) => row.id === id)
  if (from === -1) return null
  const to = from + delta
  return to < 0 || to >= rows.length ? null : to
}

/** What the tag of an engine row says in place of 'Built in'. */
export const ENGINE_TAG_WORDS = 'Built in engine'

/**
 * Whether placing `id` at `toIndex` (counted among the other rows, as the registry does) puts a row above the engine row of an `engineFirst` group that was not
 * above it: the move the person confirms before it is made.
 */
export function movesAboveEngine (group: Pick<IntegrationGroup, 'engineFirst'>, rows: readonly IntegrationRow[], id: string, toIndex: number): boolean {
  if (group.engineFirst !== true) return false
  const others = rows.filter((row) => row.id !== id)
  const moved = rows.find((row) => row.id === id)
  if (moved === undefined) return false
  const was = new Set(rows.slice(0, Math.max(0, rows.findIndex((row) => row.engine === true))).map((row) => row.id))
  others.splice(Math.min(toIndex, others.length), 0, moved)
  const engineAt = others.findIndex((row) => row.engine === true)
  return engineAt !== -1 && others.slice(0, engineAt).some((row) => !was.has(row.id))
}

/** Who the line of a found domain names: the person's proxy, or the tunnel integration (a record whose integration the registry cannot name says only what it is). */
const foundVia = (carrier: FoundCarrier): string => carrier.kind === 'proxy' ? 'your proxy' : carrier.name ?? 'a tunnel integration'

/** The line under the Orivon row of a found domain: who looks its names up, and that nobody told the browser; switched off, that its names open nowhere. */
export function foundWords (carrier: FoundCarrier, state: IntegrationRow['state']): string {
  return state === 'off'
    ? `Off, so these names open nowhere. Found automatically through ${foundVia(carrier)}`
    : `Through ${foundVia(carrier)}, found automatically`
}

/** What a found domain's switch is called for a screen reader: the engine row's name alone would not say which names it is for. */
export const foundLabel = (row: Pick<IntegrationRow, 'name' | 'key'>): string => `${row.name} for names ending ${row.key}`

/** The words on a found domain's Forget button, and what it does, which is said where the pointer rests. */
export const FORGET_FOUND_WORDS = 'Forget'
export const forgetFoundWords = (row: Pick<IntegrationRow, 'key'>, carrier: FoundCarrier): string =>
  `Forget ${row.key}: it is found again the next time a name under it opens through ${foundVia(carrier)}`

/** The line under a name resolver the build lists that is not added: where it stands and why, and that names under its namespace wait for it while it is being added and open nowhere otherwise. */
export function pendingResolverWords (pending: Extract<RowPending, { kind: 'resolver' }>, key: string): string {
  const lead = pending.state === 'installing' ? 'Being added now' : `Not added: ${pending.reason}`
  const later = pending.state === 'private' ? 'A normal window adds it.' : pending.state === 'installing' ? '' : pending.state === 'unreadable' ? 'It counts as added again once that list can be used.' : 'Orivon tries again each time it starts.'
  return [lead + '.', later, pending.state === 'installing' ? `Names under ${key} wait for it.` : `Names under ${key} open nowhere meanwhile.`].filter((part) => part !== '').join(' ')
}

/** The line under the Orivon row of a closed namespace: off while it is below the resolver, and what placing it above does. */
export function pendingEngineWords (pending: Extract<RowPending, { kind: 'engine' }>, key: string): string {
  if (pending.held === true) return `Off while a name resolver this browser carries for ${key} is not added: a name under ${key} that the resolvers above do not answer opens nowhere, and is never looked up in DNS.`
  return pending.first
    ? `Above the resolver: names under ${key} are looked up in DNS, through your proxy or tunnel when you use one. Place it below the resolver to close them again.`
    : `Off while the resolver above is not added: names under ${key} open nowhere, and are never looked up in DNS. Place it above the resolver to look them up in DNS instead.`
}

/** The words on the Try again button of a resolver not added, and what it does, which is said where the pointer rests. */
export const TRY_AGAIN_WORDS = 'Try again'
export const tryAgainWords = (row: Pick<IntegrationRow, 'name'>): string => `Try adding ${row.name} again, with every check an install makes`

/** What the sheet before a move above the engine row says the integration will do, in plain words. */
export function engineMoveWords (name: string, groupKey: string): string {
  return groupKey === '*'
    ? `${name} will answer every name no other resolver covers, in place of the built-in engine, which looks them up on the internet's DNS or lets your proxy or tunnel do it.`
    : `${name} will answer names ending ${groupKey}, in place of the built-in engine, which looks them up on the internet's DNS or lets your proxy or tunnel do it.`
}

/** What a screen reader hears after a move: 'MINE moved to 2 of 5'. */
export function movedWords (name: string, toIndex: number, total: number): string {
  return `${name} moved to ${String(toIndex + 1)} of ${String(total)}`
}

/** The words for a row Orivon switched off: they replace the health words, and the row offers no switch. */
export const turnedOffWords = (reason: string): string => `Turned off by Orivon: ${reason}`

/** What a row says of the row a package keeps it in step with (`IntegrationRow.followsRow`): the row has no switch, since that row decides whether it is on. */
export const followsWords = (follows: string): string => `Follows ${follows}`

/** Whether the row has a switch, Default or Make default: not one Orivon turned off. */
export const offersControls = (row: Pick<IntegrationRow, 'turnedOff'>): boolean => row.turnedOff === undefined

/** The types whose replacement is asked in a question that the browser refuses in a private window: a Crypto decides what is signed, an AI agent reads what is asked and a protocol serves its scheme's pages, so each is chosen in a normal window. */
const CHOSEN_IN_NORMAL_WINDOW: ReadonlySet<string> = new Set(['crypto', 'ai-agent', 'protocol'])

/** Whether Make default is offered on the row: not in a private window on a row of a type that is chosen in a normal window, where the press could only be refused. */
export const offersMakeDefault = (row: Pick<IntegrationRow, 'type'>, isPrivate: boolean): boolean => !isPrivate || !CHOSEN_IN_NORMAL_WINDOW.has(row.type)

/** Whether a Remove is shown on the row itself, which is the way out of a row Orivon turned off: installed, in a normal window. */
export const showsRemove = (row: Pick<IntegrationRow, 'turnedOff' | 'builtIn'>, isPrivate: boolean): boolean => row.turnedOff !== undefined && !row.builtIn && !isPrivate

/** Whether the health is Orivon's own failure to start the row, which is nothing the person owes. */
const couldNotStart = (health: RowHealth): boolean => health.status === 'needs-setup' && health.startFailed === true

/** What a row says of its health: a word for a working one, the reason for one that needs the person or that is not the one in use; for one Orivon could not start, the reason alone. */
export function healthWords (health: RowHealth): string {
  switch (health.status) {
    case 'working': return 'Working'
    case 'starting': return 'Starting'
    case 'off': return health.reason ?? 'Off'
    case 'needs-setup': return health.reason === undefined ? 'Needs setup' : couldNotStart(health) ? health.reason : `Needs setup: ${health.reason}`
    case 'needs-ok': return health.reason === undefined ? 'Needs your OK' : `Needs your OK: ${health.reason}`
    case 'failing': return health.reason === undefined ? 'Failing' : `Failing: ${health.reason}`
  }
}

/** What the page says when an integration was removed but its files folder could not be deleted. */
export const FOLDER_REMAINS_WORDS = 'The integration was removed, but its files folder on this computer could not be deleted.'
export const KEPT_REMAINS_WORDS = 'The integration was removed, but Orivon could not make what its code kept unreachable. Clearing Cached files under Privacy removes it, along with everything else kept for other sites and integrations.'

/** The words for a refusal from main. A reason this page has no words for is said plainly, never as a code. */
export function refusalWords (reason: string, detail?: string): string {
  switch (reason) {
    case 'private-session': return 'Integrations are added, removed and allowed in a normal window.'
    case 'built-in': return 'A built-in can be turned off, but it is never removed.'
    case 'declined': return detail ?? 'Your dashboard stays as it was: you did not allow the new one to see your integrations.'
    case 'turned-off': return 'Orivon turned this off, so it cannot be turned on.'
    case 'in-step': return detail ?? 'A package keeps this row in step with another row, so it cannot be switched here.'
    case 'standard-off': return 'The standard of this code is off in Standards. Turn it on there first: nothing is given while it is off.'
    case 'unknown-entry': return 'That integration is no longer here.'
    case 'not-switchable': return 'A payment is never available in a private window.'
    case 'needs-confirmation': return 'Confirm the move first: it changes which names the built-in engine answers.'
    case 'engine-needed': return 'Orivon answers every name no other resolver covers, so it stays on while no resolver above it is on.'
    case 'last-web3-engine': return 'Turn on another Web3 engine first: the address bar always searches with one.'
    case 'last-web2-engine': return 'Turn on another Web2 engine first: the address bar always searches with one.'
    case 'host-running': return 'It is still running for a site. Close that site and try again.'
    case 'not-saved': return 'That change could not be saved.'
    case 'no-room': return 'Nothing was removed: the list of libraries has no room left to keep safe the copies beside this one. Removing copies this page shows as not in the list may make room. Otherwise close Orivon, move index.json out of the libraries folder of the profile and start it again: the copies stay, and are then listed here as not in the list.'
    case 'list-unreadable': return detail ?? 'A file of your integrations cannot be used, so nothing is changed. Open the version of Orivon that can read it, or start with a new list: Integrations, Health says how, and Orivon uses it after you start Orivon again.'
    case 'unavailable': return 'This cannot be done in this build.'
    case 'failed':
    case 'invalid-request': return detail ?? 'That could not be done.'
    default: return 'That could not be done.'
  }
}

/** The switch on a Web3 Score provider's row that says whether the block list it publishes is used. */
export const BLOCK_LIST_TITLE = 'Use its block list'

/** The nouns the Health view names a row's type by: singular, as a person says it. */
const TYPE_NOUN: Readonly<Record<IntegrationType, string>> = {
  account: 'Account',
  crypto: 'Cryptocurrency',
  'address-list': 'Address list',
  payment: 'Payment',
  'network-node': 'Network node',
  tunnel: 'Tunnel',
  'name-resolution': 'Name resolution',
  'data-gathering': 'Data gathering',
  'web3-score': 'Web3 Score provider',
  extension: 'Extension',
  library: 'Library',
  standard: 'Standard',
  catalogue: 'Catalogue',
  dashboard: 'Dashboard',
  search: 'Search engine',
  'link-scheme': 'Link scheme',
  'ai-agent': 'AI agent',
  protocol: 'Protocol'
}

export const typeNoun = (type: IntegrationType): string => TYPE_NOUN[type]

/** Whether a row has a card in the Health view. A row that stands Off for another row's sake (a node whose reading row is Off) is no choice of the person's: its card says where to turn that row on. */
const hasCard = (row: IntegrationRow): boolean => row.turnedOff !== undefined || row.health.status === 'needs-ok' || (row.health.status === 'needs-setup' && (row.state !== 'off' || row.health.heldOff === true)) || (row.state !== 'off' && row.health.status === 'failing')

/** Whether a row with a card needs the person to do something: a node held Off for another row's sake keeps its card and its words, but the person's own row decides it, so it lights no dot. */
const needsPerson = (row: IntegrationRow): boolean => hasCard(row) && row.health.heldOff !== true

/**
 * The integrations the Health view has a card for, each once however many keys it answers: one Orivon turned off, one that
 * fails, one stopped until the person says yes to its site's new publisher, and one that cannot answer until the person acts. A
 * row the person switched off is not a problem. Those Orivon turned off come first, then the failing ones.
 */
export function problemRows (snapshot: Snapshot): IntegrationRow[] {
  const rank = (row: IntegrationRow): number => row.turnedOff !== undefined ? 0 : row.health.status === 'failing' ? 1 : 2
  const first = new Map<string, IntegrationRow>()
  for (const row of snapshot.rows) {
    const held = first.get(row.id)
    if (hasCard(row) && (held === undefined || rank(row) < rank(held))) first.set(row.id, row)
  }
  return [...first.values()].sort((a, b) => rank(a) - rank(b))
}

/** Whether any integration needs the person (`needsPerson`), a list it could not use is set aside, or records this version cannot read hold a site's integrations: Settings' line for Integrations and the index's Health row show the amber dot. */
export const needsAttention = (snapshot: Snapshot): boolean => snapshot.blocked !== undefined || snapshot.rows.some(needsPerson) || (snapshot.kept?.length ?? 0) > 0 || snapshot.keptNoSite !== undefined

/** What main says after a set-aside beyond the copy: how the release of what the site left behind ended, and whether everything the records held was taken back. */
export interface SetAsideAfter {
  readonly release?: string
  readonly leftover?: string
}

/** The words after records were set aside: how many, for which site (`null`: the ones that name none), where the copy of each file that held them is, and what could not be finished. */
export function setAsideWords (origin: string | null, records: number, copies: readonly string[], after: SetAsideAfter = {}): string {
  const one = records === 1
  const kept = copies.length === 1 ? `A copy of the file that held ${one ? 'it' : 'them'} is kept as ${copies[0] ?? ''}` : `Copies of the files that held ${one ? 'it' : 'them'} are kept as ${copies.join(' and ')}`
  const named = origin === null ? `${one ? 'record that names' : 'records that name'} no site` : `${one ? 'record' : 'records'} kept for ${origin}`
  const done = `Set aside ${String(records)} ${named}, and took back what the integrations ${one ? 'it' : 'they'} held were given. ${kept} in the integrations folder of your profile.`
  const files = after.release === 'stuck' ? ' Orivon could not remove the libraries and files the site left behind, and tries again when it starts.'
    : after.release === 'unfinished' ? ' Orivon could not remove all the libraries and files the site left behind, and does not try again when it starts.' : ''
  const rest = after.leftover === undefined ? '' : ' Not everything those integrations were given could be taken back.'
  return `${done}${files}${rest}`
}

/** A copy a set-aside kept, as a line of the list: its file name and when it was made. */
export function copyWords (copy: { readonly name: string, readonly at: number }): string {
  return `${copy.name} (${new Date(copy.at).toISOString().slice(0, 16).replace('T', ' ')} UTC)`
}

/** The words for a request to set records aside that main refused; the generic words for a refusal would talk of an integration. `detail` is the copy of installed.json a half-done set-aside kept. */
export function setAsideRefusalWords (reason: string, detail?: string): string {
  switch (reason) {
    case 'private-session': return 'Records are set aside in a normal window.'
    case 'unknown-entry': return 'No record this version cannot read is kept for that site any more.'
    case 'not-saved': return 'Nothing was set aside: Orivon could not copy the file that holds the records, or write it again, so the records are still kept.'
    case 'list-unreadable': return detail === undefined
      ? 'Nothing was set aside: a file of your integrations cannot be used, so the rows kept in installed.json cannot be written. Open the version of Orivon that can read that file, or start with a new list from the card above, which Orivon uses after you start it again.'
      : `Nothing was set aside. ${detail}`
    case 'half-set-aside': return `Only part of it was set aside: the rows kept in installed.json are, and a copy of that file is kept as ${detail ?? 'a file beside it'}. The records in grants.json could not be written and are still kept. Press Set aside again to finish.`
    default: return refusalWords(reason)
  }
}

/** What a card of the Health view says and offers for a row. */
export interface HealthCard {
  readonly row: IntegrationRow
  readonly typeWords: string
  readonly words: string
  /** When a failing row started to fail. */
  readonly since?: number
  /** The groups 'Use the built-in instead' puts back, when the row is an installed one that can go back. */
  readonly goBack: readonly IntegrationGroup[]
  /** The code 'Find one' looks for a provider of. */
  readonly findCode: string | null
  readonly remove: boolean
  /** 'Report this problem': for a row that fails and one Orivon could not start, when the page can report. A setup the person owes is not a problem to report. */
  readonly report: boolean
}

export function healthCard (row: IntegrationRow, snapshot: Snapshot, isPrivate: boolean, canFindOne: boolean, canReport: boolean): HealthCard {
  const controls = offersControls(row)
  const keys = snapshot.rows.filter((each) => each.id === row.id)
  const goBack = controls && !row.builtIn
    ? snapshot.groups.filter((group) => group.canGoBack && keys.some((each) => each.type === group.type && each.key === group.key))
    : []
  return {
    row,
    typeWords: typeNoun(row.type),
    words: controls ? healthWords(row.health) : turnedOffWords(row.turnedOff as string),
    ...(controls && row.health.status === 'failing' && row.health.since !== undefined ? { since: row.health.since } : {}),
    goBack,
    findCode: controls && canFindOne && row.health.status === 'needs-setup' && row.health.code !== undefined ? row.health.code : null,
    remove: showsRemove(row, isPrivate),
    report: controls && canReport && (row.health.status === 'failing' || couldNotStart(row.health))
  }
}

/** The title of the Scores list's switch, and what it changes for the person, in either state. */
export const MIX_TITLE = 'Mix several providers'

export function mixDetail (on: boolean): string {
  const unlocks = 'Softer colours and automatic connection need the first provider and no warnings.'
  return on
    ? `The first provider that answers sets the level you see. ${unlocks}`
    : `Only the first provider is asked, so the others learn nothing about the sites you visit. ${unlocks}`
}

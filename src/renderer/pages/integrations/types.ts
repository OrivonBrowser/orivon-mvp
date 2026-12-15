// What the UI holds of the registry, and what a view, an entry section and an index row are. The row and group types are a
// copy of the ones main sends (`src/main/integrations/page-rows.ts`): a page imports types, never values, from main, so a change to one is made in both.
import type { IntegrationType } from '../../../contracts/integrations.js'
import type { NodeKind } from '../../../standards/module-format.js'
import type { SearchFacts } from '../../../main/integrations/builtins/search.js'
import type { BudgetRow } from '../../../main/standards/budget-rows.js'
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import type { GrantIconKind } from '../shared/grant-icons.js'
import type { PackagesFeed } from './packages-feed.js'
import type { Place } from './router.js'

export type { IntegrationType }

export type GroupKind = 'exclusive' | 'ordered' | 'additive'
export type EntryState = 'on' | 'off' | 'ask' | 'idle'
export type HealthStatus = 'working' | 'starting' | 'needs-setup' | 'needs-ok' | 'failing' | 'off'

export interface RowHealth {
  readonly status: HealthStatus
  readonly reason?: string
  /** The code a row that needs setup is missing a provider of. */
  readonly code?: string
  /** When a failing row started to fail (milliseconds since the epoch). */
  readonly since?: number
  /** Set on a row that needs setup because Orivon could not start it. */
  readonly startFailed?: true
  /** Set on a row that stands Off for another row's sake, which the person did not choose: the reason says where to turn that row on. */
  readonly heldOff?: true
}

/** Who a use is answered through: the browser-wide order, or the one integration named for the row alone. */
export type UseVia =
  | { readonly kind: 'browser' }
  | { readonly kind: 'integration', readonly id: string, readonly name: string }

/** One code a row uses, and whether anything answers it for the row. */
export interface RowUse {
  readonly code: string
  readonly optional: boolean
  readonly via: UseVia
  readonly answered: boolean
  /** Nothing answers it and the row does without now, because another family of its uses is answered whole. */
  readonly spared?: true
  /** The name of a row chosen for this one alone that the router passes over now, so the browser-wide order answers. */
  readonly notAnswering?: string
}

/** What the page says of a row of a closed namespace's group; a copy of `PagePending` in `src/main/integrations/page-rows.ts`. */
export type RowPending =
  | { readonly kind: 'resolver', readonly state: 'installing' | 'refused' | 'given-up' | 'private' | 'unreadable', readonly reason: string, readonly canTryAgain: boolean }
  | { readonly kind: 'engine', readonly first: boolean, readonly canPlace: boolean, readonly held?: true }

/** Who looks up the names under a found domain: the person's own proxy, or a tunnel integration (`name` is absent while the registry cannot say which). */
export type FoundCarrier = { readonly kind: 'proxy' } | { readonly kind: 'integration', readonly name?: string }

/** How many sites and integrations hold a grant of a standard that is off; a copy of `StandardHolders` in `src/main/integrations/page-rows.ts`. */
export interface StandardHolders {
  readonly sites: number
  readonly integrations: number
}

/** What the page reads of a standard's module to place the row in a section of the Standards page (`PageModule`): the integration type that implements the code, the kind of node it defines, and who may ask for it. */
export interface StandardModuleFacts {
  readonly kind: string
  readonly nodeKind?: NodeKind
  readonly browserOnly?: true
  readonly coreAnswered?: true
}

export interface IntegrationRow {
  readonly id: string
  readonly key: string
  readonly type: IntegrationType
  readonly name: string
  readonly builtIn: boolean
  /** The engine row of a group of name resolvers (shown as Orivon): no Remove, no page of its own, and it wears the tag 'Built in engine'. */
  readonly engine?: true
  readonly site?: string
  readonly endpoint?: string
  /** The integration's own words for loading through the row, as its declaration gave them. */
  readonly rowNote?: string
  readonly state: EntryState
  readonly order: number
  readonly isDefault: boolean
  readonly health: RowHealth
  readonly privateWindows: boolean
  /** Why Orivon turned the row off, when it did. */
  readonly turnedOff?: string
  /** Set when the provider that answers for the row is switched off now: the row stays on, and a request goes past it. */
  readonly switchedOff?: true
  /** A widget a site offers: a row of the dashboard type that a new tab never opens. */
  readonly widget?: true
  /** A few words on the row: the node a built-in works through, where an Account keeps its keys, the path an Address list derives. */
  readonly note?: string
  /** The id of the bundled mark a built-in shows beside its name (`pages/shared/service-icon.ts`); never set on an installed row. */
  readonly icon?: string
  /** The code a standard's row defines (`ETH_NET_0_1`); set on the rows of the standard type only. */
  readonly code?: string
  /** The module of the code, set on a standard's row whose code a module of the browser defines; absent for an installed code. */
  readonly module?: StandardModuleFacts
  /** The sites and integrations that hold a grant of a standard that is off, which is refused while it is. Set on a standard row that is off and has holders. */
  readonly held?: StandardHolders
  /** Set on the engine row of a group made for a domain found for a proxy or a tunnel integration: its switch and Forget act on that record, it has no grip and no page, and its key is the domain. */
  readonly found?: { readonly carrier: FoundCarrier }
  /** Set on the rows of a group made for a namespace whose name resolver the build lists and the profile has not added: the resolver's row (where it stands, why, and whether Try again is offered) and the engine row (whether the person placed it above the resolver, and whether this window may). Neither has a page; their order and Try again act on that record. */
  readonly pending?: RowPending
  /** The codes the row uses, each with who answers it for the row. Absent for a row that uses none. */
  readonly uses?: readonly RowUse[]
  /** The `data:` URL of the icon an installed integration names, vetted by main (`Snapshot.icons`, set on the row by `withIcons`); never set on a built-in. */
  readonly iconUrl?: string
  /** A Web3 Score provider's block list: whether it is used, and what the browser holds of it. Absent in a build without the switch. */
  readonly blockList?: { readonly on: boolean, readonly note?: string }
  /** An installed Crypto or Address list whose tests at install all passed. */
  readonly verified?: true
  /** An installed Account that keeps keys on this computer: its Remove says that its recovery phrases are deleted with it. */
  readonly keepsKeys?: true
  /** The words that name the row a package keeps this row in step with; the row has no switch and says `followsWords`. */
  readonly followsRow?: string
  /** What a search engine's row is to the address bar: the mode it searches in, the id Settings keeps for it and the address it opens. Set on a row of the search type only. */
  readonly search?: SearchFacts
  /** What the Web3 Score providers say of the integration, as the mark its row wears (`src/trust/integration-mark.ts`); absent for a row that is no integration's code to judge. */
  readonly mark?: IntegrationMark
}

/** A stored row of the page, by what addresses it. */
export interface ServingRow {
  readonly id: string
  readonly key: string
}

export interface IntegrationGroup {
  readonly type: IntegrationType
  readonly key: string
  readonly kind: GroupKind
  readonly keepsDefault: boolean
  readonly heading: string | null
  readonly empty: boolean
  /** The rows, stored under another key, that serve this one: the group lists each beside its own rows. */
  readonly servedBy: readonly ServingRow[]
  readonly canGoBack: boolean
  readonly backWords: 'Back to built-in' | 'Ask each time'
  /** The kind of node the group's code is, sent on every group of a network node: the list puts a heading over the groups of each kind. */
  readonly nodeKind?: NodeKind
  /** What the group's code is called, and what it serves in its module's words, on a group of a network node whose module the browser holds. */
  readonly title?: string
  readonly serves?: string
  /** A group of name resolvers whose names the internet's DNS answers: a move above its engine row is confirmed first. */
  readonly engineFirst?: true
  /** A line under the heading, for a scheme whose links open in the browser. */
  readonly note?: string
  /** Set on the group of a link scheme: what its links do now (asking each time, an integration inside Orivon, or the system's app), and the rows that can open them inside Orivon; with none, the choice 'orivon' is unavailable. `setLinkChoice` sets it. `about` is what its links open, in the person's words; absent for a scheme main holds no words for. */
  readonly linkChoice?: { readonly current: 'ask' | 'orivon' | 'system', readonly openers: readonly ServingRow[], readonly about?: string }
}

/** The place a record type no source gathers yet holds in the load order; none of a group's rows. */
export interface IntegrationGap {
  readonly id: string
  readonly key: string
  /** Its place among the data-gathering rows, counted as their `order` is. */
  readonly order: number
  /** The id of the bundled mark of its record type. */
  readonly icon?: string
}

/** A site that rows of installed.json or records of grants.json this version of Orivon cannot read are kept for: what they hold and the way out, in words main wrote. */
export interface KeptSite {
  readonly origin: string
  readonly records: number
  readonly words: string
  /** What the second press of 'Set aside' says it does. */
  readonly confirm: string
}

/** The records of grants.json and the rows of installed.json this version cannot read that name no site, which no site's card counts: what they hold and the way out, in words main wrote. */
export interface KeptNoSite {
  readonly records: number
  readonly words: string
  /** What the second press of 'Set aside' says it does. */
  readonly confirm: string
}

/** A copy of grants.json or installed.json that an earlier set-aside kept, by its file name and when it was made (milliseconds since the epoch). */
export interface SetAsideCopy {
  readonly name: string
  readonly at: number
}

/** What the Tunnel list reads of the browser's tunnel setting; a copy of `BrowserTunnelFacts` in `src/main/integrations/page-rows.ts`. */
export interface BrowserTunnelFacts {
  /** Whether the whole browser is sent through a tunnel. */
  readonly everywhere: boolean
  /** The tunnel that carries what has no choice of its own. */
  readonly kind: 'nym' | 'socks5' | 'integration'
}

export interface Snapshot {
  readonly rows: readonly IntegrationRow[]
  readonly groups: readonly IntegrationGroup[]
  readonly gaps: readonly IntegrationGap[]
  /** The sites records this version cannot read are kept for; absent when none is. */
  readonly kept?: readonly KeptSite[]
  /** The records and rows that name no site; absent when there are none. */
  readonly keptNoSite?: KeptNoSite
  /** The copies of grants.json and installed.json that set-asides kept, the newest first; absent when there are none. */
  readonly copies?: readonly SetAsideCopy[]
  /** How many older copies `copies` leaves out. */
  readonly copiesMore?: number
  /** Whether every Web3 Score provider that is on is asked; absent when this build has no switch for it. */
  readonly scoreMix?: boolean
  /** Whether AI agents may run; absent when this build has no switch for it. */
  readonly agentsOn?: boolean
  /** The browser's tunnel setting; absent when this build does not send it. */
  readonly browserTunnel?: BrowserTunnelFacts
  /** The words that say a file of the registry is there and cannot be used, and the way out; absent while every file can be used. */
  readonly blocked?: string
  /** Each file of the registry that cannot be used, for the card that offers a new list; absent while every file can be used. */
  readonly blockedFiles?: readonly BlockedFileInfo[]
  /** In a private window, the Accounts it leaves out because the person did not allow them there; absent when it leaves none out. */
  readonly leftOut?: readonly IntegrationRow[]
  /** The vetted icon of each installed integration that has one, as a `data:` URL by row id. */
  readonly icons?: Readonly<Record<string, string>>
  /** The files set aside in the profile folder, by this run or an earlier start; absent when there are none. */
  readonly setAside?: readonly SetAsideInfo[]
  /** Whether integrations may be loaded from a folder, and how many are; absent when this build has no switch. */
  readonly unpacked?: { readonly on: boolean, readonly count: number }
  /** The ids of the load order's rows the browser recommends an order for, in the order a fresh profile holds them; absent while main does not say. */
  readonly recommendedLoad?: readonly string[]
  /** The schemes served now that share an identity, each group in the person's order (the first is taken at its word); absent when no identity is shared. */
  readonly schemeOrder?: readonly SchemeOrderGroup[]
}

/** The schemes served now that declare one identity, as main lists them. */
export interface SchemeOrderGroup {
  readonly identity: string
  readonly claims: readonly SchemeOrderClaim[]
}

/** One scheme of a group: the id and key (the scheme) of its row, which a move names, and the name the row is listed by. */
export interface SchemeOrderClaim {
  readonly id: string
  readonly key: string
  readonly name: string
}

/** A file that "Start with a new list" set aside, and the copy beside it. */
export interface SetAsideInfo {
  /** The file's own name (`installed.json`). */
  readonly file: string
  /** The name it was moved to, in the integrations folder. */
  readonly name: string
  /** The copy of the same bytes that stands beside it. */
  readonly copy?: string
  /** Whether this build can show the file in the system's file manager. */
  readonly canShow: boolean
}

/** A file of the registry that this build cannot use, as main describes it. */
export interface BlockedFileInfo {
  /** The file's name (`installed.json`): the page names the file in a request, main knows where it is. */
  readonly file: string
  /** What the file holds. */
  readonly what: string
  /** Where the file is below the profile folder. */
  readonly path: string
  /** What the second press does and what it may forget. Absent when Orivon has no copy of the file to keep: `byHand` then says how to start a new list. */
  readonly confirm?: string
  /** How to start a new list by hand, when no copy of the file can be made: no button is offered. */
  readonly byHand?: string
  /** The name the file was moved to; the new list is used from the next start. */
  readonly movedTo?: string
  /** What the card says once the file was moved. */
  readonly moved?: string
  /** Whether this build can show the file in the system's file manager. */
  readonly canShow: boolean
}

/** Why main did not do what was asked, as it answers. */
export interface Refusal {
  readonly ok: false
  readonly reason: string
  readonly detail?: string
}
/** `folderRemains`: the integration a removal took out of the browser left its files folder on this computer, which could not be deleted. */
export type Reply = { readonly ok: true, readonly folderRemains?: true } | Refusal

export interface PageContext {
  readonly snapshot: Snapshot
  readonly isPrivate: boolean
  readonly canAddFromSite: boolean
  readonly canFindOne: boolean
  /** Whether this build can open a report about an integration that failed. */
  readonly canReportProblem: boolean
  /** Whether this build can look for a source of a record type nobody gathers. */
  readonly canFindSource: boolean
  /** One request to the integrations domain in main, `type` first. */
  request: <T = Reply>(type: string, body?: object) => Promise<T>
  /** A path of this UI, such as `/integrations/type/network-node` (`pathFor`). `stay` is for a move inside one page (a code or a scheme chosen): it keeps the scroll place and the keyboard. */
  navigate: (path: string, stay?: boolean) => void
  /** The address now: path, query and hash, as a link to it would read. */
  address: () => string
  /** Takes the person to another of the browser's pages, through main. */
  openPage: (page: string, path: string) => void
  /** Another section of the page that holds this UI shows `rest`, without loading the page again. */
  showSection: (section: string, rest?: string) => void
  /** Fetches the registry again and draws; a view calls it once main has changed something. */
  refresh: () => void
  /** Draws again from what the page holds, for a change that is only the page's own (an armed button). */
  repaint: () => void
  /** Holds redraws that arrive from elsewhere while the person is dragging; returns the release. */
  holdRedraws: () => () => void
  /**
   * Whether this draw is for a change main announced: a row made from the same words as in the last draw keeps its element, so a
   * gesture on it is not cut. Any other draw (a place, a command's answer, an armed button) makes every row again.
   */
  readonly keepRows: boolean
  /** The packages the index draws (the shelf, the providers of each type, the search), read from main while the index is on show. */
  readonly packages: PackagesFeed
  /** Says something to a screen reader. */
  announce: (words: string) => void
  /** The words for the last thing main refused, shown above the list. */
  say: (words: string | null) => void
}

export interface TypeInfo {
  readonly type: IntegrationType
  /** In the index and over the list. */
  readonly label: string
  /** The line under the label. */
  readonly blurb: string
}

/** What a type's own view changes in the generic list (`views/type-list.ts`, `views/row.ts`). */
export interface RowParts {
  /** The words ahead of "Built in" or the site on a row's second line, in place of the row's note. */
  readonly words?: (row: IntegrationRow) => string | undefined
  /** What stands at the end of a row in place of its group's control; a row Orivon turned off keeps none. `place` is the row's focus key in this group, which differs from its home key for a row that serves the group. */
  readonly control?: (row: IntegrationRow, group: IntegrationGroup, ctx: PageContext, place: string) => ReadonlyArray<HTMLElement | null>
  /** The width in pixels the control column keeps on every row when a type's controls are wider than a switch, so each row's status starts in one place. */
  readonly controlWidth?: number
  /** A block under the type's line; it takes the place of "Nothing here yet" when the type has no group. */
  readonly lead?: (ctx: PageContext) => HTMLElement | null
}

/** A type's list. A type without its own view in `TYPE_VIEWS` is drawn by the generic one. */
export interface TypeView {
  /** `place` is the place the page shows, for a type that has places under its list. */
  render: (root: HTMLElement, info: TypeInfo, ctx: PageContext, place: Place) => void
  /** Called when the page moves to another view. */
  leave?: () => void
  /**
   * A change main announced differs from the last draw only in the marks the rows wear: draws them where the nodes stand, so
   * nothing the person is pressing is replaced. False when the view cannot, and the page draws it again.
   */
  remark?: (snapshot: Snapshot, info: TypeInfo) => boolean
}

/** A view that is not a type's list: an integration's page, Health, Loading. */
export interface PageView {
  render: (root: HTMLElement, place: Place, ctx: PageContext) => void
  leave?: () => void
  /** As `TypeView.remark`. */
  remark?: (snapshot: Snapshot) => boolean
  /** What stands at the right end of the line that holds the link back, over the view; null or absent leaves the line with the link alone. */
  crumb?: (place: Place, ctx: PageContext) => HTMLElement | null
}

/** A part of an integration's page. Null leaves it out. */
export interface EntrySection {
  readonly id: string
  readonly title: string
  /** The wide column, or the narrow one beside it (under it on a narrow page). */
  readonly column: 'main' | 'side'
  /** Sections run top to bottom by this number inside their column; the first is 10. */
  readonly order: number
  render: (rows: readonly IntegrationRow[], ctx: PageContext, entry: EntryDetail) => HTMLElement | null
  /**
   * A change main announced gave the page's rows no new mark, so the page keeps its nodes and draws nothing again. A section that follows
   * main data outside the registry and the detail (what `render` asks for through `ctx.request`) asks again here, and may only ask: it
   * repaints through `ctx.repaint` when the answer differs, never replaces a node under a press.
   */
  remark?: (rows: readonly IntegrationRow[], ctx: PageContext) => void
}

/** What the page that holds this UI gives it: the part of the address after the section's name, where to write it, and a way to light the dot of its line. Settings' `SectionNav` is one. */
export interface Host {
  readonly rest: () => string
  readonly onRest: (listener: (rest: string) => void) => () => void
  readonly go: (rest: string) => void
  readonly replace: (rest: string) => void
  readonly scrollToTop: () => void
  readonly showSection: (section: string, rest?: string) => void
  /** Whether something needs the person: the holding page draws its line for this UI with the amber dot. */
  readonly attention: (needs: boolean) => void
}

/** One row of the index: where it leads, how many it holds and whether it needs the person. */
export interface IndexLink {
  readonly id: string
  readonly label: string
  /** The place the row opens. */
  readonly place: Place
  /** What follows the section's name in the address it opens. */
  readonly rest: string
  readonly count: number | null
  readonly attention: boolean
  readonly icon: () => SVGSVGElement
}

/** The rows of the index between two hairlines, in the order the registry lists them. */
export type IndexGroup = readonly IndexLink[]

/** A line of the index. */
export interface IndexItem {
  readonly id: string
  readonly label: string
  readonly place: Place
  /** Draws the line's glyph, a new element at each call; the index sizes it. */
  readonly icon: () => SVGSVGElement
  /** A number shown beside the label; null shows none. */
  count?: (snapshot: Snapshot) => number | null
  /** True draws the amber dot. */
  attention?: (snapshot: Snapshot) => boolean
}

/** The detail main sends for one integration; a copy of `EntryDetail` in `src/main/integrations/entry-detail.ts`, so a change to one is made in both. */
export interface LevelFact {
  readonly level: number
  readonly by: string
}

/** One group of a code an integration uses, with the words and risk the install question drew it with. */
export interface DetailUseGroup {
  readonly id: string
  /** The module's own words for what the group lets the integration do. */
  readonly words: string
  /** The row's words as the site-info popup words a site's row of the group: "Alpha network (read)". */
  readonly rowWords: string
  readonly risk: 'low' | 'medium' | 'high' | 'severe'
  /** The integration cannot do without it. */
  readonly required: boolean
  readonly on: boolean
  /** Whether the row is a switch. */
  readonly switchable: boolean
  /** The words of the rule of this version that leaves the use off the integration, when one does. */
  readonly leftOff?: string
}

export interface DetailUse {
  readonly code: string
  /** The module's title, or the code itself when no module describes it. */
  readonly title: string
  /** The glyph of the code's rows. */
  readonly icon: GrantIconKind
  readonly words: string
  readonly optional: boolean
  readonly why?: string
  readonly answeredBy?: string
  readonly chosen?: string
  readonly browserDefault?: string
  readonly options: ReadonlyArray<{ readonly id: string, readonly name: string }>
  readonly changeable: boolean
  /** The browser itself answers every group the integration was granted of the code. */
  readonly byBrowser?: true
  /** The name of a row chosen for this integration alone that the router passes over now. */
  readonly notAnswering?: string
  /** The groups of the code the entry lists, in the module's order; none for a code with no group to switch. */
  readonly groups?: readonly DetailUseGroup[]
  /** The integration holds a grant of the code and the standard that defines it is off in Settings: the grant serves nothing until the standard is on. */
  readonly standardOff?: true
}

export interface DetailGrant {
  readonly id: string
  readonly words: string
  readonly detail?: string
  readonly icon: GrantIconKind
  readonly risk: number
  readonly optional: boolean
  readonly on: boolean
}

export interface EntryDetail {
  readonly id: string
  readonly name: string
  readonly type: IntegrationType
  readonly builtIn: boolean
  readonly origin?: string
  readonly site?: string
  readonly chips: readonly string[]
  readonly score?: LevelFact
  readonly about: string
  readonly provides: ReadonlyArray<{ readonly label: string, readonly values: readonly string[] }>
  readonly verification?: { readonly verified: boolean, readonly words: string }
  readonly connection?: string
  readonly health: { readonly status: HealthStatus, readonly reason?: string, readonly since?: number }
  readonly canRestart: boolean
  readonly canClearData?: boolean
  readonly grants: readonly DetailGrant[]
  readonly uses: readonly DetailUse[]
  /** The metered groups the integration holds, with today's use; absent from an older answer. */
  readonly budgets?: readonly BudgetRow[]
  readonly usedBy: ReadonlyArray<{ readonly site: string, readonly grantedAt: number, readonly standardOff?: true }>
  readonly update: { readonly hash?: string, readonly version?: string, readonly installedAt: number, readonly heldBack?: string }
  readonly privateWindows: { readonly settable: boolean, readonly allowed: boolean, readonly words: string }
  readonly turnedOffByOrivon?: string
  readonly removable: boolean
  /** Said above the Remove button: removing it leaves it unable to be added back for now. */
  readonly removeWarning?: string
}

export type { CarriedMember, PackageMember, PackageCard, PackageDetail, PackagesAnswer, PackagePictureAnswer, PackageAnswer, PackageCandidate, FindPackageAnswer } from './package-types.js'

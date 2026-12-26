// The shapes of the site-info surface (`./site-info-controller.ts`): what it answers and offers, and what it takes injected. Types only.
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import type { AddOneReply } from '../integrations/install-entry-points.js'
import type { SiteInfo, SiteTunnelKind } from './site-info.js'
import type { BudgetRequest } from './site-use-budgets.js'
import type { revokeAccountSpecific } from './site-wallet-access.js'
import type { AddressPick } from '../wallet/site-choice.js'
import type { CodeUseRow, GroupFigures } from './site-uses.js'
import type { TurnOnResult } from './site-switches.js'
import type { ApplyOutcome } from '../install/app-updates.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { SiteTrust } from '../browsing/site-trust.js'
import type { ProxyTestReply } from '../route/route-domain.js'
import type { TunnelTestReply } from './tunnel-views.js'

export interface SiteSummary {
  /** What the toolbar key's visibility switches on: true for every ordinary
   * website, whose popover lists what it may do, and for an app that has
   * asked for a capability or picked a file/folder. */
  readonly asked: boolean
  readonly warning: boolean
  /** An app whose permissions are not all granted: a declared capability is switched off, or the app was never let in. The key wears a dot. */
  readonly missing: boolean
}

/** What the controller asks of the first visit (`../install/first-visit.ts`), injected so it never imports it. */
export interface AppEntry {
  /** Why `origin` is an app Orivon was never let into, when it is one. */
  readonly notLetIn: (origin: string) => 'later' | 'declined' | undefined
  /** The standard codes the manifest of `origin` declared when it was last read and not let in; undefined when this run has not read it. */
  readonly declaredBy?: (origin: string) => readonly string[] | undefined
  /** Gives the first-visit question back for `origin`. */
  readonly askAgain: (origin: string) => Promise<boolean>
  /** Called after a switch of the popup moved, so the key can show or drop its dot. */
  readonly changed: () => void
}

export interface StorageDeclaration {
  readonly filesQuotaBytes: number | undefined
  readonly codeVersion: string | undefined
}

/** What the tunnel menu needs of the settings to set the proxy in place; injected so the controller never imports the settings store. */
export interface ProxySetup {
  /** The address saved, '' when none. */
  readonly address: () => string
  /** Saves `text`, as Settings does: refused when the settings hold the choice fixed, invalid when the settings do not take it. */
  readonly save: (text: string) => 'ok' | 'invalid' | 'refused'
  /** Whether the tunnel answers, as Settings' Test asks it. */
  readonly test: (kind: SiteTunnelKind) => Promise<ProxyTestReply | TunnelTestReply>
}

export interface SiteInfoController {
  siteSummaryFor: (url: string) => Promise<SiteSummary>
  siteInfoFor: (url: string) => Promise<SiteInfo>
  /** `info` as it is for the tab the popover is about, whose session decides the tunnel of a page opened through an app's tunnel. */
  inSession: (info: SiteInfo, session: object | undefined) => SiteInfo
  /** `info` with the tunnel of the whole browser, for the popup's Browser-wide panel. Left as it is while routes are not running. Apart from `siteInfoFor` because the toolbar asks that on every tab change and has no use for it. */
  withBrowserTunnel: (info: SiteInfo) => SiteInfo
  /** `webContentsId` is the tab the trust is shown for: the document it shows decides whether the Unprotected mark shows. */
  siteTrustFor: (url: string, webContentsId?: number) => Promise<SiteTrust | null>
  /** Whether the files of the page at `url` came from an unprotected mount (`../browsing/site-trust.ts`'s `servedUnprotected`), read without waiting for a Web3 Score provider. False for an address the verifier does not serve and nothing is known of; true for one it serves whose files nothing is known of. `webContentsId` is the tab whose own route the read follows. */
  servedUnprotectedFor: (url: string, webContentsId?: number) => Promise<boolean>
  /** What the manifest and the pin declare about storage -- the two facts
   * `../permissions/site-data-runner.js`'s disk measurements need but
   * cannot read themselves (that file stays broker/loader-free). `null`
   * for an unregistered origin: nothing here to declare. */
  storageDeclarationFor: (url: string) => Promise<StorageDeclaration | null>
  /** Adds the integration `id` that the site at `origin` brings, asking the person in the tab that asked; the words of a refusal are the install's. */
  addIntegration: (origin: string, id: string, caller?: DialogCaller) => Promise<AddOneReply>
  /** The path inside Settings of the card of the integration `id` that the site at `origin` brings and the browser holds: its own page, or the details of the extension a carried declaration became. */
  integrationPathFor: (origin: string, id: string) => string
  /** Takes the update offered for `origin` (`../install/app-updates.ts`): refused for any CID but the pending offer. */
  applyUpdate: (origin: string, cid: string, caller?: DialogCaller) => Promise<ApplyOutcome>
  /** The tunnel popover's facts about the tab `tabId`: the tunnel its websites go through and what it is doing, and for a tab showing a website everything that website's own panel tells and its "Always" switch. Undefined for a tab that is not open, and while routes are not running. */
  tabInfoFor: (tabId: string) => Promise<SiteInfo | undefined>
  /** The origin of the website the popup for the tab `tabId` is about, '' when it is about none. */
  tabShownOrigin: (tabId: string) => string
  /**
   * Gives the tab the tunnel `kind` for every website it opens, or none (null), and the website it shows too while that website has an entry of its own (the row moves for good,
   * ADR-0104): false when it could not be done (the tab is gone, the tunnel cannot be chosen, the settings cannot be read, a window held to a tunnel, the tab could not move to the session
   * the choice calls for, the entry could not be changed, or the website has an entry and `shownOrigin` is not the one the tab shows now). A failed move leaves the tab as it was.
   */
  setTabTunnel: (tabId: string, kind: SiteTunnelKind | null, shownOrigin?: string) => Promise<boolean>
  /** "Always use for this site": saves what the tab's panel shows as the website's own entry (`on`), or takes the entry away with the tab keeping what it does. False when it could not be done, or `shownOrigin` is not the website the tab shows now. */
  setSiteAlways: (tabId: string, on: boolean, shownOrigin: string) => Promise<boolean>
  /** Sends a website or an installed app through the tunnel `kind`, or through none (null): false when it could not be done (no address for that tunnel, the tunnel is off, this computer, or the choice could not be kept). */
  setTunnel: (origin: string, kind: SiteTunnelKind | null) => Promise<boolean>
  /** Sends the whole browser through the tunnel `kind`, or takes it off its tunnel (null): false when it could not be done (no address for that tunnel, the tunnel is off or gone, the settings cannot be read, a window held to a tunnel). */
  setBrowserTunnel: (kind: SiteTunnelKind | null) => boolean
  /** Whether the network nodes follow the tunnel too: false when it could not be done (the settings cannot be read, a window held to a tunnel). */
  setNodesTunnel: (on: boolean) => boolean
  /** Saves the address of the person's proxy from the menu: refused in a window held to a tunnel, invalid when it is not host:port. */
  setProxyAddress: (text: string) => 'ok' | 'invalid' | 'refused'
  /** Whether a tunnel answers, as Settings' Test asks it; null in a window held to a tunnel, which never tests the person's own proxy. */
  testTunnel: (kind: SiteTunnelKind) => Promise<ProxyTestReply | TunnelTestReply | null>
  /** The name of the package whose page the listed tunnel `key` opens; undefined for one with no page, or not listed. */
  tunnelPageOf: (key: SiteTunnelKind) => string | undefined
  /** The groups of standard codes `origin` holds, one row each, never folded: what the wallet, the limits and the switches read. Empty for an origin that holds none or is no origin. */
  usesFor: (origin: string) => readonly CodeUseRow[]
  /**
   * The switch of one code group on the Uses page. Off takes the grant back. On grants it for good: the person put the switch there
   * to answer the question, so no other is asked; refused for a code or group the browser does not describe, or when the grant could not be kept.
   */
  useSwitch: (origin: string, code: string, group: string, on: boolean, figures?: GroupFigures) => 'ok' | 'refused'
  /** The limits the site's grant of the group holds now, which `useSwitch` takes back with it when it switches the group on again; undefined when it holds none. */
  useFigures: (origin: string, code: string, group: string) => GroupFigures | undefined
  /**
   * The daily budget of a metered group the site holds for good, changed from the Uses page: `request` is checked as Settings checks it (a code, a group and a whole number
   * inside the bounds), and the budget is never no limit. Refused for a group the page lists without a box, such as one given only this time.
   */
  useBudget: (origin: string, request: BudgetRequest) => 'ok' | 'refused'
  /** The switch of an integration the site brings and runs for itself, on the account it was let use: takes the grant back. Whether there was one. */
  revokeAccountSpecific: (origin: string, declarationId: string) => boolean
  /** Moves the origin's address for a wallet code: its own group or the main one, and the list it comes from. Refused for a list that is not on for the code. */
  chooseAddress: (origin: string, code: string, pick: AddressPick) => Promise<'ok' | 'refused'>
  turnOn: (origin: string, capability: CapabilityKind, shownPatterns: readonly Pattern[]) => Promise<TurnOnResult>
  turnOff: (origin: string, capability: CapabilityKind) => Promise<void>
  revokePickedPath: (origin: string, pickId: string) => Promise<void>
  /** Forgets the pages read for the site's integrations and the websites it let them read, and the reads of the site itself as a website: part of deleting the data of a site. */
  forgetWebReads: (origin: string) => void
  /** "Delete data" of a local file: its grants, session, saved files and record. False for a key that is not one, or when a step failed. */
  deleteLocalFileData: (key: string) => Promise<boolean>
  /** Gives the first-visit question back for an app that was never let in; false when the origin is not one. */
  reviewPermissions: (origin: string) => Promise<boolean>
  /** Loads the site from `row` before the others, or by the person's order again (null). False for an origin the verifier does not serve and for a row that is not one of the table. */
  setLoadFrom: (origin: string, row: string | null) => boolean
  /** Compares two sources for the site, or stops. False for an origin the verifier does not serve. */
  setCrossCheck: (origin: string, on: boolean) => boolean
  /** After a stored change of where `origin` loads from: waits until the site's service workers are gone, then reloads every tab on it but `front`, which the caller reloads itself. */
  afterLoadChoice: (origin: string, front: object | undefined) => Promise<void>
}

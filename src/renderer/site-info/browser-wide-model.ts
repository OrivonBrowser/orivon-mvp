import type { BrowserTunnel, SiteInfo, SiteTunnelKind } from '../../main/permissions/site-info.js'
import type { TabTunnelChoice } from '../../main/route/tab-tunnel.js'
import { ownRequestsWords } from '../pages/shared/tunnel-words.js'
import { UNREADABLE_HINT } from './tunnel-view.js'
import { heldLine, inUseLine, tunnelRows } from './tunnels-model.js'
import type { NodesModel, PromptModel, TunnelLine, TunnelListModel, TunnelView } from './tunnels-model.js'

// The tunnels popup has two panels: the first is about what the popup was opened for (this tab, site or app), the second about the
// whole browser. Which one opens, what they are called, and the Browser-wide panel's rows, nodes switch and question are composed
// here, as data, so they are tested without a DOM. The rows are `tunnels-model.ts`'s: the same ones, fed the browser's facts.

export type Panel = 'first' | 'browser'

export const BROWSER_LABEL = 'Browser-wide'
export const NODES_LINE = 'More private, but pages from these networks load more slowly.'
export const BROWSER_PROMPT = 'You are setting this tunnel browser-wide, but some tabs will keep using their tab-specific tunnel.'
export const BROWSER_FAILED = 'The tunnel could not be changed for the browser.'
/** A tab with neither a title nor an address yet. */
const UNNAMED_TAB = 'New tab'

/** What the first panel is called: what its switches act on. Only a Web3site kept offline has switches of its own; a website's rows set its tab, and a page with no tunnel of its own (this computer) is still asked about from a tab. */
export function firstPanelLabel (info: SiteInfo): string {
  return info.tunnel?.subject === 'app' ? 'This site' : 'This tab'
}

/**
 * The panel the popup opens on: Browser-wide when the whole browser is on a tunnel and the page has no choice of its own to show
 * instead (it follows the browser), else the first. A window held to a tunnel shows its rows fixed on the first panel. Decided once
 * per open: the person's own click on a panel holds until the popup closes. The popup of a page of the shell has no first panel, and is
 * decided again when its tab goes on to a website (`tunnels-page.ts`).
 */
export function initialPanel (info: SiteInfo): Panel {
  if (info.browserOnly === true) return 'browser'
  if (info.browserTunnel === undefined || info.everywhere !== true || info.tunnelHeld !== undefined) return 'first'
  return info.tunnel === undefined || info.tunnel.following ? 'browser' : 'first'
}

/** What a tab keeps, in the words of the rows: the tunnel it is set to, or none. */
export function keptWords (choice: TabTunnelChoice, tunnels: BrowserTunnel['tunnels']): string {
  if (choice === 'direct') return 'Direct'
  return tunnels.find((view) => view.key === choice)?.name ?? 'The tunnel chosen for it'
}

/** The installed tunnel `key` is, or undefined for the person's own address and the build's own. */
const installedView = (browser: BrowserTunnel, key: SiteTunnelKind): BrowserTunnel['tunnels'][number] | undefined => browser.tunnels.find((view) => view.key === key && view.from !== undefined)

/**
 * The question before a tunnel is set browser-wide: about the tabs that keep their own while any does, and, for an installed tunnel,
 * about what Orivon's own requests then depend on. Null when there is nothing to ask.
 */
function promptFor (browser: BrowserTunnel, pending: SiteTunnelKind): PromptModel | null {
  const view = installedView(browser, pending)
  const installed = view === undefined ? undefined : ownRequestsWords(view.name)
  if (browser.tabs.length === 0 && installed === undefined) return null
  return {
    text: browser.tabs.length === 0 ? '' : BROWSER_PROMPT,
    tabs: browser.tabs.map((tab) => ({ title: tab.title === '' ? UNNAMED_TAB : tab.title, kept: keptWords(tab.choice, browser.tunnels) })),
    ...(installed === undefined ? {} : { installed })
  }
}

/** Whether setting `kind` browser-wide asks first: a tunnel turned on or changed while a tab keeps its own, and an installed tunnel whenever it is chosen. */
export function asksBeforeBrowser (browser: BrowserTunnel, kind: SiteTunnelKind | null): boolean {
  if (kind === null) return false
  return browser.tabs.length > 0 || installedView(browser, kind) !== undefined
}

/** "A", "A and B", "A, B and C": the names read as a sentence. */
function listed (names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`
}

/** The label of the switch for the nodes, naming each node that runs on this computer ("Also use for Alpha and Beta nodes"), or the network nodes as Settings does while none says it runs there. */
export const nodesLabel = (names: readonly string[]): string => names.length === 0 ? 'Also use for network nodes' : `Also use for ${listed(names)} ${names.length === 1 ? 'node' : 'nodes'}`

/** The switch for the nodes; none while no network node runs, since the setting would decide nothing. */
function nodesFor (browser: BrowserTunnel, held: boolean): NodesModel | null {
  const names = browser.nodeNames
  if (names === undefined) return null
  // With no tunnel on browser-wide this cannot be turned on, as the nodes connect directly then; once saved on it can still be turned off,
  // because the nodes then refuse the websites that have a tunnel of their own.
  const idle = browser.via === null && !browser.nodes
  return { label: nodesLabel(names), line: NODES_LINE, on: browser.nodes, disabled: held || browser.unreadable || idle }
}

/**
 * The Browser-wide panel. `view.pending` is the tunnel the person moved a switch to while the question is open (null: none),
 * undefined while it is not; the question is open exactly while a tunnel is pending.
 */
export function browserListModel (info: SiteInfo, view: TunnelView): TunnelListModel {
  const browser = info.browserTunnel
  if (browser === undefined) return { rows: [], notes: [], empty: null, always: null, nodes: null, prompt: null }
  const held = info.tunnelHeld
  const fixed = held !== undefined || browser.unreadable
  const rows = tunnelRows({ via: browser.via, blocked: browser.blocked, proxy: browser.proxy, fixed, inUse: inUseLine(browser.route, browser.nym, 'browser'), tunnels: browser.tunnels, ...(held === undefined ? {} : { held }) }, view)
  const notes: TunnelLine[] = [
    ...(held === undefined ? [] : [{ text: heldLine(held, browser.tunnels), down: false }]),
    ...(browser.unreadable ? [{ text: UNREADABLE_HINT, down: true }] : [])
  ]
  const asking = view.pending !== undefined && view.pending !== null
  return { rows, notes, empty: null, always: null, nodes: nodesFor(browser, held !== undefined), prompt: asking ? promptFor(browser, view.pending) : null }
}

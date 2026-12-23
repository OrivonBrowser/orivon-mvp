// What a tab's own tunnel choice means for the websites it shows. Pure, apart from the three answers the shell supplies once.
//
// A tab can carry a choice (a tunnel or `direct`) that holds for every website opened in it until it closes, and is never
// written as a website's entry. It decides which profile each website runs in, ahead of the website's own entry:
// a tunnel choice wins over an `off` entry and over the other tunnel, and a `direct` choice wins only over a website with
// no tunnel of its own, so a tab is never less tunnelled than a promise made for a website (ADR-0101).

import { canTunnel } from './site-partition.js'
import type { Profile } from './site-partition.js'
import { isTunnelKind } from './route-state.js'
import type { TunnelKind } from './route-state.js'

/** What a tab was told to do with the websites it opens: go through a tunnel (an installed tunnel or the proxy), or go through none. */
export type TabTunnelChoice = TunnelKind | 'direct'

/** Whether `value` is a choice (a tunnel kind or `direct`): for anything read back from a file. */
export function isTabTunnelChoice (value: unknown): value is TabTunnelChoice {
  return value === 'direct' || isTunnelKind(value)
}

/** The tunnel a choice sends through, or undefined for `direct` and for no choice. */
export function tunnelOfChoice (choice: TabTunnelChoice | undefined): TunnelKind | undefined {
  return choice === undefined || choice === 'direct' ? undefined : choice
}

/**
 * The choice a tab may carry in a window held to the tunnel `held` (a private window held to a tunnel; undefined for any other window):
 * that tunnel's, or none. `direct` and the other tunnel would leave the window by a route it was promised never to use, as the
 * route store refuses an entry that is not the held tunnel.
 */
export function choiceUnderHold (choice: TabTunnelChoice | undefined, held: TunnelKind | undefined): TabTunnelChoice | undefined {
  return held === undefined || choice === held ? choice : undefined
}

/**
 * Whether a link from a tab with `choice` may open in a private window. A private window is a session of its own that can be held
 * to any tunnel but the person's own address, so a tab on that offers none rather than open the link outside it.
 */
export function offersPrivateWindow (choice: TabTunnelChoice | undefined): boolean {
  return choice !== 'socks5'
}

/**
 * The profile the website at `origin` runs in, in a tab with `choice`, given the profile its own entry calls for
 * (`ownProfile`, undefined for no entry). A direct choice keeps a website's own tunnel of any kind and sends every other website
 * direct. Undefined means the session the website would follow with no entry at all: an origin that cannot go through a tunnel
 * (this computer, anything that is not a web origin) is never in a profile.
 */
export function profileForTab (choice: TabTunnelChoice | undefined, origin: string, ownProfile: Profile | undefined): Profile | undefined {
  if (choice === undefined) return ownProfile
  if (!canTunnel(origin)) return undefined
  if (choice !== 'direct') return choice
  return ownProfile ?? 'direct'
}

/** The tunnel a page at `origin` leaves by in a tab with `choice` (`profileForTab` over the website's own profile), or undefined when it leaves by none. */
export function tunnelForTab (choice: TabTunnelChoice | undefined, origin: string, ownProfile: Profile | undefined): TunnelKind | undefined {
  const profile = profileForTab(choice, origin, ownProfile)
  return profile === undefined || profile === 'direct' ? undefined : profile
}

/**
 * The tunnel a page at `origin` leaves by: the tab's choice over the website's own profile (`profileForTab`), else, for a tab with no
 * choice and a website with no profile of its own, `browser`: the tunnel the whole browser is on (undefined when it is on none).
 */
export function tunnelOfPage (choice: TabTunnelChoice | undefined, origin: string, ownProfile: Profile | undefined, browser: TunnelKind | undefined): TunnelKind | undefined {
  if (choice === undefined && ownProfile === undefined) return browser
  return tunnelForTab(choice, origin, ownProfile)
}

/**
 * The tunnel the websites of a tab with `choice` go through when none has an entry of its own: a tunnel choice wins; otherwise
 * `unreadable` (`unreadableTunnel` in `route-hub.ts`), which a direct choice yields to as it does to a website's own tunnel; otherwise `browser`, the
 * tunnel the whole browser is on (undefined when it is not on one), which a direct choice leaves. Undefined means no tunnel.
 */
export function tabWebsitesTunnel (choice: TabTunnelChoice | undefined, browser: TunnelKind | undefined, unreadable: TunnelKind | undefined): TunnelKind | undefined {
  return tunnelOfChoice(choice) ?? unreadable ?? (choice === 'direct' ? undefined : browser)
}

/**
 * The choice a tab takes when the tunnel switch of its popover is moved to `kind` (null: the lit switch was turned off), or
 * null for a tab that is given back none. While the whole browser is on a tunnel a tab with no choice follows it, so turning the
 * tunnel off for the tab has to be a choice of its own: `direct`. Otherwise a tab with no choice already goes direct.
 */
export function choiceForSwitch (kind: TunnelKind | null, everywhere: boolean): TabTunnelChoice | null {
  if (kind !== null) return kind
  return everywhere ? 'direct' : null
}

/** Where the sockets of a website leave while tabs show it: a tunnel, or nowhere. */
export type OriginTunnel = TunnelKind | 'refused'

/**
 * The tunnel `orivon.net` takes for `origin` while the tabs with `choices` show it (undefined: a tab with no choice). A
 * call is the website's, whichever tab its page is in, so one tab with a tunnel is enough for all of them; two tabs that
 * would send it through two different tunnels leave none that is right. A direct choice takes no tunnel away from the
 * website (`profileForTab`). Undefined when no tab has a tunnel choice: the website's own route then stands.
 */
export function tunnelAcrossTabs (choices: ReadonlyArray<TabTunnelChoice | undefined>, origin: string, ownProfile: Profile | undefined, browser: TunnelKind | undefined): OriginTunnel | undefined {
  if (!canTunnel(origin) || !choices.some((choice) => tunnelOfChoice(choice) !== undefined)) return undefined
  const kinds = new Set(choices.map((choice) => tunnelOfPage(choice, origin, ownProfile, browser)).filter((kind) => kind !== undefined))
  return kinds.size > 1 ? 'refused' : [...kinds][0]
}

/** What the shell knows of its tabs, for the parts of the routes that decide per request. */
export interface TabTunnelSource {
  /** The choice of the tab whose page is the web contents `webContentsId`; undefined for a tab with none and for a contents that is no tab. */
  readonly choiceOfContents: (webContentsId: number) => TabTunnelChoice | undefined
  /** The tunnel a tab with a tunnel choice goes through, when one shows, or is loading, a page at `origin`. */
  readonly kindShowing: (origin: string) => TunnelKind | undefined
  /** The choice of a tab that shows, or is loading, a page at `origin`, `direct` included: a tab with a tunnel choice before one with `direct`. An installed app is none. */
  readonly choiceShowing: (origin: string) => TabTunnelChoice | undefined
  /** The choice of every tab that shows, or is loading, a page at `origin`, when one of them is a tunnel; undefined otherwise, and for an installed app. */
  readonly choicesShowing?: (origin: string) => ReadonlyArray<TabTunnelChoice | undefined> | undefined
}

let source: TabTunnelSource | undefined

/** Called once at start by the shell, which owns the tabs: `route/` never imports them. */
export function setTabTunnelSource (next: TabTunnelSource | undefined): void {
  source = next
}

/** The choice of the tab showing web contents `webContentsId`, or undefined. */
export function tabChoiceOfContents (webContentsId: number): TabTunnelChoice | undefined {
  return source?.choiceOfContents(webContentsId)
}

/** The tunnel a tab with a tunnel choice sends the website at `origin` through, while one shows or loads it. */
export function tabKindShowing (origin: string): TunnelKind | undefined {
  return source?.kindShowing(origin)
}

/** The choice of a tab that shows, or is loading, the website at `origin`: what a read made for that page must follow, as the page's own session does (`profileForTab`). */
export function tabChoiceShowing (origin: string): TabTunnelChoice | undefined {
  return source?.choiceShowing(origin)
}

/** The choices of the tabs showing `origin`, when one of them is a tunnel. */
export function tabChoicesShowing (origin: string): ReadonlyArray<TabTunnelChoice | undefined> | undefined {
  return source?.choicesShowing?.(origin)
}

const movedListeners = new Set<() => void>()

/** Called when a tab went to another page, which it does too when its choice moves the website it shows: a website's sockets may be going the wrong way after it. */
export function tabRoutesMoved (): void {
  for (const listener of [...movedListeners]) listener()
}

export function onTabRoutesMoved (listener: () => void): () => void {
  movedListeners.add(listener)
  return () => { movedListeners.delete(listener) }
}

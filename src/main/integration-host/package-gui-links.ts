// The links of a package's own page: a link or `window.open` the person pressed there opens an ordinary tab in front, only for an `https` address the drawing declaration's granted
// `https.connect` covers, and that tab holds one return pass to a loopback listener of the declaration (`../sessions/own-port-question.ts`), so a sign-in opened this way can answer it.
// Every other popup and navigation stays refused (`../shell/lock-navigation.ts`, and the sandbox of the page). No Electron runtime import, so the rules run under plain vitest.
import { canonicalAddress, classifyAddress, isPublicUnicast } from '../../broker/policy/address.js'
import { hostSpecKind, parsePattern, portMatches } from '../../broker/policy/connect-patterns.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Pattern } from '../../contracts/index.js'
import { INTEGRATION_GUI_LINK_CHANNEL } from '../channels.js'
import { GESTURE_WINDOW_MS } from '../extensions/side-panel-gesture.js'
import { namesThisComputerAt } from '../sessions/local-node-ports.js'
import { grantReturnPass } from '../sessions/own-port-question.js'
import { TabInteraction } from '../site-settings/tab-interaction.js'
import type { InputTab } from '../site-settings/tab-interaction.js'

/** What the broker knows of the drawing declaration, read at each press and each request. */
export interface PageLinkGrants {
  /** The `https.connect` patterns granted to `principal` now; undefined when it is not granted. */
  readonly connectPatterns: (principal: Principal) => readonly Pattern[] | undefined
  /** The ports `principal` listens on now that no other principal also listens on. */
  readonly ownPorts: (principal: Principal) => ReadonlySet<number>
}

/** The tab a link opened. */
export interface LinkedTab {
  readonly id: number
  once: (event: 'destroyed', listener: () => void) => unknown
}

/** The package page as this reads it. */
export type LinkingPage = InputTab & {
  on: (event: 'will-frame-navigate', listener: (event: { readonly url: string, readonly isMainFrame: boolean }) => void) => unknown
  readonly mainFrame: unknown
  readonly ipc: { on: (channel: string, listener: (event: { readonly senderFrame: unknown }, address: unknown) => void) => unknown }
}

/** A host that is not a name or address of this computer or of a home network, as far as its spelling says: what `*` covers. */
function isPublicHost (url: string, host: string): boolean {
  if (classifyAddress(host) !== 'unparseable') return isPublicUnicast(host)
  const name = host.replace(/\.+$/, '')
  return name.includes('.') && !name.endsWith('.local') && !namesThisComputerAt(url)
}

/** Whether `address` is an `https` URL one of `patterns` covers by the host and port it spells. Nothing is resolved: the tab connects as any tab does. */
export function linkCovered (address: string, patterns: readonly Pattern[]): boolean {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const port = url.port === '' ? 443 : Number(url.port)
  return patterns.some((pattern) => {
    const parsed = parsePattern(pattern)
    if (parsed === null || !portMatches(parsed.port, port)) return false
    switch (hostSpecKind(parsed.host)) {
      case 'any-public-unicast': return isPublicHost(address, host)
      case 'address-literal': return canonicalAddress(host) === canonicalAddress(parsed.host.replace(/^\[|\]$/g, ''))
      case 'hostname': return parsed.host.toLowerCase() === host
      case 'authorises-nothing': return false
    }
  })
}

/**
 * Hears what `page` asks to open and where it navigates, and opens a tab through `openTab` for one the person pressed that `principal`'s grant covers. One press opens at most one tab.
 * A new window is asked over `INTEGRATION_GUI_LINK_CHANNEL` by the page's preload, since the page's sandbox lets it open none; the lock goes on refusing the navigation.
 */
export function openPressedLinks (page: LinkingPage, principal: Principal, grants: PageLinkGrants, openTab: (url: string) => LinkedTab | undefined, clock: () => number = Date.now): void {
  const presses = new TabInteraction<LinkingPage>(clock)
  presses.watch(page)
  const follow = (url: string): void => {
    const { at, consumed } = presses.read(page)
    if (at === null || consumed || clock() - at > GESTURE_WINDOW_MS) return
    if (!linkCovered(url, grants.connectPatterns(principal) ?? [])) return
    presses.consume(page)
    const tab = openTab(url)
    if (tab === undefined) return
    tab.once('destroyed', grantReturnPass(tab.id, () => grants.ownPorts(principal)))
  }
  page.ipc.on(INTEGRATION_GUI_LINK_CHANNEL, (event, address) => {
    if (event.senderFrame === page.mainFrame && typeof address === 'string') follow(address)
  })
  // Not `will-navigate`: the lock refuses the navigation at this event, after which that one is not raised.
  page.on('will-frame-navigate', (event) => { if (event.isMainFrame) follow(event.url) })
}

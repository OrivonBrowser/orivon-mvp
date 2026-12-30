// The site-info popup's own command channel -- one page of Orivon
// capability switches, a Web3 Score page, and a Cookies and site data
// page, all for the ONE origin this popup was opened for. The same
// sender-identity check as ../networks/networks-ipc.ts, against the site-info
// popup's own webContents instead of the Available networks popup's.
//
// THE ORIGIN IS FIXED AT CONSTRUCTION, NEVER A COMMAND FIELD. Every
// command below acts on exactly the `origin` this function was called
// with -- the same origin `./site-info-panel.js` derived
// before creating the popup, itself from the active tab, never from
// anything the popup's own page could claim about itself.

import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { SITE_INFO_COMMAND_CHANNEL } from '../channels.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { parseInternalUrl } from '../pages/internal-pages.js'
import type { InternalPageId } from '../pages/internal-pages.js'
import type { AddOneReply } from '../integrations/install-entry-points.js'
import { isKnownTunnel } from '../route/tunnel-keys.js'
import type { SiteInfo } from './site-info.js'
import { foldUseRows, switchedOffUses } from './site-uses.js'
import { pairsOf } from '../consent/code-row-pairs.js'
import type { ProxyTestReply } from '../route/route-domain.js'
import type { TunnelTestReply } from './tunnel-views.js'
import type { SiteInfoController } from './site-info-controller.js'
import { scoreFilterBlocks } from '../browsing/score-filter-enforcer.js'
import type { SiteTrust } from '../browsing/site-trust.js'
import type { ApplyOutcome } from '../install/app-updates.js'
import { dialogCallerFor } from '../install/dialog-caller.js'
import { browserStorageEstimateFor, orivonStorageFor } from './site-data-runner.js'
import { isLocalFileKey, originFromUrl } from '../../broker/policy/origin.js'
import type { CookieView } from '../privacy/cookie-list.js'
import { cookieViewsFor, removeSiteCookie, removeSiteCookies } from '../privacy/cookie-runner.js'
import { clearOriginData } from '../privacy/origin-data.js'
import type { BrowserStorageEstimate } from './site-data-runner.js'
import type { SitePermissionsAccess, SitePermissionsView } from '../site-settings/site-permissions-view.js'

export interface SiteDataSnapshot {
  readonly cookieCount: number
  /** The site's cookies by name and flags, never by value. */
  readonly cookies: readonly CookieView[]
  readonly browserStorage: BrowserStorageEstimate | null
  readonly orivonFilesBytes: number
  readonly orivonFilesQuotaBytes: number | undefined
  readonly orivonCodeBytes: number
  readonly orivonCodeVersion: string | undefined
}

/** The answer to the tunnel switch: whether it was done, and the info the popup then draws. */
export interface TunnelResult {
  readonly ok: boolean
  readonly info: SiteInfo
}

/** The answer to saving the proxy's address from the menu: whether it was saved and, if not, why, with the info the popup then draws. */
export interface ProxyAddressResult {
  readonly ok: boolean
  readonly reason?: 'invalid' | 'refused'
  readonly info: SiteInfo
}

/** The answer to a switch or a daily budget of the Uses page: whether it was done, and the info the popup then draws. */
export interface UseSwitchResult {
  readonly ok: boolean
  readonly info: SiteInfo
}

/** The answer to a change of address on the Uses page: whether it was done, and the info the popup then draws. */
export interface WalletChoiceResult {
  readonly ok: boolean
  readonly info: SiteInfo
}

/** The answer to Add to browser on the Uses page: how the install ended, in words when it was refused, and the info the popup then draws. */
export interface AddIntegrationResult extends AddOneReply {
  readonly info: SiteInfo
}

export interface ApplyResult {
  readonly info: SiteInfo
  /** Capabilities the person tried to turn on whose manifest had changed
   * since the row was shown -- see `site-switches.js`'s `turnOnCapability`
   * doc. The popup redraws from `info` regardless; this is what lets it
   * also say WHY one row did not move. */
  readonly staleCapabilities: readonly CapabilityKind[]
  /** Capabilities the person tried to turn on that nothing could grant: no manifest is loaded for the site, or it no longer declares them. Nothing changed for these, so a reload would not apply anything. */
  readonly refusedCapabilities: readonly CapabilityKind[]
}

export type SiteInfoCommand =
  | { type: 'get' }
  | { type: 'trust' }
  | { type: 'data' }
  /** One Confirm click, one or more switches at once. Each `on: true`
   * change carries `shownPatterns` -- the popup's own copy of the row it
   * displayed -- so a manifest that changed underneath a long-open popup
   * fails that one capability closed rather than granting a surprise. */
  | { type: 'apply'; changes: ReadonlyArray<{ capability: CapabilityKind; on: boolean; shownPatterns: readonly Pattern[] }> }
  /** This site's per-site permissions, for the origin the popover was built for: null when it has none. */
  | { type: 'sitePermissions' }
  /** One answer for one kind: `value` is `default`, `allow` or `block`; main refuses a kind that is not offered. */
  | { type: 'setSitePermission'; kind: string; value: string }
  | { type: 'revokePickedPath'; pickId: string }
  /** One switch of the Uses page: a group of a standard code the site holds, taken back (off) or given back (on). On is accepted only for a row the person switched off in this popup. */
  | { type: 'useSwitch'; code: string; group: string; on: boolean }
  /** The daily budget of a metered group the site holds for good, in the unit its module counts in (`dailyBudget` is null for a cleared box). Names no origin: main takes the popup's own, checks the three fields as Settings does and refuses no limit. */
  | { type: 'useBudget'; code: string; group: string; dailyBudget: number | null }
  /** The switch of a row under "Brings its own" that runs for the site on an account: takes what the site let it use back. `id` is the declaration's id; main refuses one with no grant. */
  | { type: 'accountSwitch'; id: string }
  /** The address a wallet code the site holds is answered with: `mode` its own address or the main one, `listId` the list it comes from. Names no group and no origin: main takes both. Refused for a code the site does not hold and a list that is not on for the code. */
  | { type: 'walletChoice'; code: string; mode?: 'main' | 'separate'; listId?: string }
  /** Adds the integration `id` this popup's site brings (a row of `SiteInfo.brings`), asking the person in the tab that is in front. Main refuses an id the site's manifest does not list as not yet added. */
  | { type: 'addIntegration'; id: string }
  /** Opens, in Settings, the card of the integration `id` this popup lists as added (a row of `SiteInfo.brings` with `added`), and gives the popup way. Main refuses an id the popup does not list as added. */
  | { type: 'openIntegration'; id: string }
  /** Takes the update offered for this popup's origin: `cid` must name exactly the pending offer, and main refuses any other. */
  | { type: 'applyUpdate'; cid: string }
  /** "Open <home>": a new tab at the `domain` this origin's manifest names. No argument: main reads the name, the popup never supplies one. */
  | { type: 'openHome' }
  /** "Report a problem with this site": a new tab at the address this origin's manifest gives as `support.issues`. No argument: main reads it, the popup never supplies one. */
  | { type: 'openSupport' }
  | { type: 'clearBrowserData' }
  /** One cookie of this site, by the key the last `data` answer gave it. */
  | { type: 'removeCookie'; key: string }
  | { type: 'clearCookies' }
  | { type: 'reload' }
  /** Loads this site from `row` (a row of the load order) before the others, or by the person's order again (null); main stores it, takes the site's service workers off, then reloads every tab on the site. Answers whether it was stored. */
  | { type: 'setLoadFrom'; row: string | null }
  /** Compares two sources for this site, or stops; main stores it, takes the site's service workers off, then reloads every tab on the site. Answers whether it was stored. */
  | { type: 'setCrossCheck'; on: boolean }
  /** The "Change the order for every site" link: opens Settings at the load order. No argument: this handler is the only place that names where the table is. */
  | { type: 'openLoadOrder' }
  /** The tunnel of a website or an installed app: one of the listed tunnels, or none (null). Answers whether it was done, with the popup's info as it is after. On the popup of a tab, `shownOrigin` is the website the rows were drawn for: main acts on the one the tab shows now, and refuses a move of that website's entry when the two differ. */
  | { type: 'setTunnel'; kind: string | null; shownOrigin?: string }
  /** "Always use for this site", on the popup of a tab only: keeps what the panel shows as the website's own choice, or lets it go. No origin to act on: main reads the website from the tab, and refuses when it is not `shownOrigin`, the one the panel was drawn for. */
  | { type: 'setSiteAlways'; on: boolean; shownOrigin: string }
  /** The tunnel of the whole browser: one of the listed tunnels, or none (null). Answers whether it was done, with the popup's info as it is after. */
  | { type: 'setBrowserTunnel'; kind: string | null }
  /** Whether the network nodes follow the tunnel too. Answers whether it was done, with the popup's info as it is after. */
  | { type: 'setNodesTunnel'; on: boolean }
  /** The address of the person's proxy, typed in the menu: main checks it as Settings does and saves it. Refused in a window held to a tunnel. */
  | { type: 'setProxyAddress'; text: string }
  /** Whether a tunnel answers, as Settings' Test asks it: it names no address, main tests the one saved. Answers nothing in a window held to a tunnel. */
  | { type: 'testTunnel'; kind: string }
  /** "Delete data" of the local file this popup was opened for: no argument, main reads the key. Answers whether every step succeeded. */
  | { type: 'deleteLocalFile' }
  /** "Review permissions" of an app that was never let in: the question is given back and the tab in front reloads, so the first visit asks again. No argument: main reads the origin. */
  | { type: 'reviewPermissions' }
  | { type: 'openSiteSettings' }
  /** The tunnel list's links to Settings > Tunnels: `everywhere` lands on the browser-wide switch. */
  | { type: 'openTunnelSettings'; everywhere: boolean }
  /** "Open GUI" on a tunnel's row: its key, never an address. Main looks its package's page up again and ignores a key that is not a listed tunnel with one. */
  | { type: 'openTunnelPage'; kind: string }
  /** The extensions disclosure's own "Manage" link (docs/planning/extensions-
   * exploration.md): opens the Extensions view of Integrations the same way
   * `openSiteSettings` opens the Site settings page. */
  | { type: 'openExtensions' }
  /** The Certificate row: closes this popup and opens the certificate viewer for the active tab. */
  | { type: 'certificate' }
  /** Same contract as ../networks/networks-ipc.ts's own `contentHeight`. */
  | { type: 'contentHeight'; height: number }
  /** A "?" on the Web3 Score page: closes this popup and opens the page that says what the levels mean. No argument: main knows the page. */
  | { type: 'openScoreHelp' }
  /** Escape in the popup's page: closes the popup. No argument. */
  | { type: 'close' }

/** Identity alone is not enough (open-questions.md A269), the same reason
 * ../networks/networks-ipc.ts's own `isFromNetworksPanel` checks the URL too --
 * see that function's doc. `popupUrl` is the address this popup was created
 * with, which `lock-navigation.ts` refuses to ever change. */
export function isFromSiteInfoWindow (event: IpcMainInvokeEvent, siteInfoWebContents: WebContents, popupUrl: string): boolean {
  return event.senderFrame !== null && event.senderFrame === siteInfoWebContents.mainFrame && event.senderFrame.url === popupUrl
}

/** Opens the page of the listed tunnel `kind`, if it is one and it has a page; a tunnel's key is all a document says. */
export function openTunnelPage (controller: Pick<SiteInfoController, 'tunnelPageOf'>, kind: unknown, openInternal: (page: InternalPageId, path: string) => void): void {
  const name = isKnownTunnel(kind) ? controller.tunnelPageOf(kind) : undefined
  const place = name === undefined ? null : parseInternalUrl(`orivon://integrations/GUI/${encodeURIComponent(name)}`)
  if (place !== null) openInternal(place.page, place.path)
}

async function collectSiteData (
  controller: SiteInfoController,
  origin: string,
  userDataPath: string,
  activeWebContents: () => WebContents | undefined
): Promise<SiteDataSnapshot> {
  const declaration = await controller.storageDeclarationFor(origin)
  const tab = activeWebContents()
  const [orivon, cookies, browserStorage] = await Promise.all([
    orivonStorageFor(userDataPath, origin, declaration?.filesQuotaBytes, declaration?.codeVersion),
    // A local file has no cookies of its own: its session keeps them apart from the web, and a host-less address names none.
    tab === undefined || isLocalFileKey(origin) ? [] : cookieViewsFor(tab.session.cookies, new URL(origin).hostname),
    tab === undefined ? null : browserStorageEstimateFor(tab, origin)
  ])
  return {
    cookieCount: cookies.length,
    cookies,
    browserStorage,
    orivonFilesBytes: orivon.filesBytes,
    orivonFilesQuotaBytes: orivon.filesQuotaBytes,
    orivonCodeBytes: orivon.codeBytes,
    orivonCodeVersion: orivon.codeVersion
  }
}

export function registerSiteInfoIpc (
  siteInfoWebContents: WebContents,
  popupUrl: string,
  controller: SiteInfoController,
  origin: string,
  userDataPath: string,
  activeWebContents: () => WebContents | undefined,
  reloadActiveTab: () => void,
  openSettings: (path?: string) => void,
  openExtensions: () => void,
  onContentHeight: (height: number) => void = () => {},
  openCertificate: () => void = () => {},
  sitePermissions: SitePermissionsAccess = { view: () => null, set: () => null, forgetAppAnswers: () => {} },
  closePopup: () => void = () => {},
  openHome: (domain: string) => void = () => {},
  openScoreHelp: () => void = () => {},
  openSupport: (url: string) => void = () => {},
  openInternal: (page: InternalPageId, path: string) => void = () => {}
): void {
  // Rows the person switched off here stay in the list, off, until this popup closes, so the switch can be put back; a new popup starts with none.
  const switchedOff = switchedOffUses()
  // What the popover says of the tab it is about: a website opened through the proxy from a routed app, the requests a block list cancelled, and the tunnel of the whole browser for the Browser-wide panel.
  const withRoute = (info: SiteInfo): SiteInfo => {
    const routed = controller.withBrowserTunnel(controller.inSession(info, activeWebContents()?.session))
    const uses = switchedOff.merge(routed.uses)
    const shown = uses === routed.uses ? routed : { ...routed, uses }
    const blocked = scoreFilterBlocks.of(activeWebContents())
    return blocked === 0 ? shown : { ...shown, blockedByLists: blocked }
  }
  // After the site's service workers are gone, and on every tab of the site: a worker the old source registered would answer a reload sent sooner from its own cache, and a tab left alone would go on showing the old source's page.
  const reloadForChoice = async (): Promise<void> => {
    try {
      await controller.afterLoadChoice(origin, activeWebContents())
    } finally {
      reloadActiveTab()
    }
  }
  const showChoice = (): void => {
    reloadForChoice().catch((error: unknown) => { console.error('[site-info] could not reload the site after its source changed', origin, error) })
  }
  // On the popup's own webContents: the handler goes with it, and two windows
  // can each have one open.
  siteInfoWebContents.ipc.handle(SITE_INFO_COMMAND_CHANNEL, async (
    event: IpcMainInvokeEvent,
    command: SiteInfoCommand
  ): Promise<void | boolean | SiteInfo | SiteTrust | null | SiteDataSnapshot | ApplyResult | TunnelResult | ProxyAddressResult | UseSwitchResult | WalletChoiceResult | AddIntegrationResult | ProxyTestReply | TunnelTestReply | SitePermissionsView | ApplyOutcome> => {
    if (!isFromSiteInfoWindow(event, siteInfoWebContents, popupUrl)) return

    switch (command.type) {
      case 'get':
        return withRoute(await controller.siteInfoFor(origin))
      case 'trust':
        return await controller.siteTrustFor(origin, activeWebContents()?.id)
      case 'data':
        return await collectSiteData(controller, origin, userDataPath, activeWebContents)
      case 'apply': {
        const staleCapabilities: CapabilityKind[] = []
        const refusedCapabilities: CapabilityKind[] = []
        for (const change of command.changes) {
          if (change.on) {
            const result = await controller.turnOn(origin, change.capability, change.shownPatterns)
            if (result === 'stale') staleCapabilities.push(change.capability)
            else if (result !== 'ok') refusedCapabilities.push(change.capability)
          } else {
            await controller.turnOff(origin, change.capability)
          }
        }
        return { info: withRoute(await controller.siteInfoFor(origin)), staleCapabilities, refusedCapabilities }
      }
      case 'sitePermissions':
        return sitePermissions.view(origin)
      case 'setSitePermission':
        return typeof command.kind === 'string' && typeof command.value === 'string' ? sitePermissions.set(origin, command.kind, command.value) : null
      case 'applyUpdate': {
        if (typeof command.cid !== 'string') return { ok: false, reason: 'no such offer' }
        const tab = activeWebContents()
        return await controller.applyUpdate(origin, command.cid, tab === undefined ? undefined : dialogCallerFor(tab))
      }
      case 'openHome': {
        const home = (await controller.siteInfoFor(origin)).homeDomain
        if (home !== undefined) openHome(home)
        return
      }
      case 'openSupport': {
        const issues = (await controller.siteInfoFor(origin)).supportIssues
        if (issues !== undefined && issues.startsWith('https://')) openSupport(issues)
        return
      }
      case 'useSwitch': {
        const { code, group, on } = command
        const valid = typeof code === 'string' && typeof group === 'string' && typeof on === 'boolean'
        if (!valid) return { ok: false, info: withRoute(await controller.siteInfoFor(origin)) } satisfies UseSwitchResult
        // The row as the popup draws it: one that says the same as others stands for each of their groups, and its switch moves every one.
        const row = on ? switchedOff.covering(code, group) : foldUseRows(controller.usesFor(origin)).find((candidate) => pairsOf(candidate).some((pair) => pair.code === code && pair.group === group))
        // Only a switch the person could see is moved: off a row the site holds, on a row they switched off here. A group at a time, through the one path that revokes or grants.
        // Read before the grant goes: taking it back forgets the limits the person set.
        const figures = on || row === undefined ? [] : pairsOf(row).flatMap((pair) => { const held = controller.useFigures(origin, pair.code, pair.group); return held === undefined ? [] : [{ ...pair, ...held }] })
        const moved = row === undefined ? [] : pairsOf(row).map((pair) => {
          const limits = on ? switchedOff.figuresOf(pair.code, pair.group) : undefined
          return controller.useSwitch(origin, pair.code, pair.group, on, ...(limits === undefined ? [] : [limits]))
        })
        const ok = moved.length > 0 && moved.every((outcome) => outcome === 'ok')
        if (ok && on) switchedOff.on(code, group)
        else if (ok && row !== undefined) switchedOff.off(row, figures)
        return { ok, info: withRoute(await controller.siteInfoFor(origin)) } satisfies UseSwitchResult
      }
      case 'useBudget': {
        // Only these three fields are read: a command that names a site, a principal or anything else is not heard.
        const { code, group, dailyBudget } = command
        const ok = controller.useBudget(origin, { code, group, dailyBudget }) === 'ok'
        return { ok, info: withRoute(await controller.siteInfoFor(origin)) } satisfies UseSwitchResult
      }
      case 'accountSwitch': {
        const ok = typeof command.id === 'string' && controller.revokeAccountSpecific(origin, command.id)
        return { ok, info: withRoute(await controller.siteInfoFor(origin)) } satisfies UseSwitchResult
      }
      case 'walletChoice': {
        const { code, mode, listId } = command
        const valid = typeof code === 'string' && (mode === undefined || mode === 'main' || mode === 'separate') && (listId === undefined || typeof listId === 'string')
        // Only a code the site holds in this popup has its address moved.
        const held = valid && controller.usesFor(origin).some((candidate) => candidate.code === code && candidate.on)
        const ok = held && await controller.chooseAddress(origin, code, { ...(mode === undefined ? {} : { mode }), ...(listId === undefined ? {} : { listId }) }) === 'ok'
        return { ok, info: withRoute(await controller.siteInfoFor(origin)) } satisfies WalletChoiceResult
      }
      case 'addIntegration': {
        // Only an integration the popup lists is added, whatever id a document sends.
        const offered = typeof command.id === 'string' && (await controller.siteInfoFor(origin)).brings?.some((row) => row.id === command.id && row.added !== true) === true
        const tab = activeWebContents()
        const reply: AddOneReply = offered
          ? await controller.addIntegration(origin, command.id, tab === undefined ? undefined : dialogCallerFor(tab))
          : { outcome: 'refused', words: 'This site does not bring that.' }
        return { ...reply, info: withRoute(await controller.siteInfoFor(origin)) } satisfies AddIntegrationResult
      }
      case 'openIntegration': {
        // Only a row the popup lists as added is opened, whatever id a document sends.
        const listed = typeof command.id === 'string' && (await controller.siteInfoFor(origin)).brings?.some((row) => row.id === command.id && row.added === true) === true
        if (listed) openInternal('settings', controller.integrationPathFor(origin, command.id))
        return listed
      }
      case 'revokePickedPath':
        await controller.revokePickedPath(origin, command.pickId)
        return withRoute(await controller.siteInfoFor(origin))
      case 'clearBrowserData': {
        const tab = activeWebContents()
        if (tab === undefined) return false
        sitePermissions.forgetAppAnswers(origin)
        try {
          await clearOriginData(tab.session, origin)
        } catch (error) {
          console.error('[site-info] clearData failed', origin, error)
          return false
        } finally {
          controller.forgetWebReads(origin)
        }
        return true
      }
      case 'removeCookie': {
        const tab = activeWebContents()
        if (tab === undefined || originFromUrl(tab.getURL()) !== origin || typeof command.key !== 'string') return
        await removeSiteCookie(tab.session.cookies, new URL(origin).hostname, command.key)
        return
      }
      case 'clearCookies': {
        const tab = activeWebContents()
        if (tab === undefined || originFromUrl(tab.getURL()) !== origin) return
        await removeSiteCookies(tab.session.cookies, new URL(origin).hostname)
        return
      }
      case 'setTunnel': {
        if (command.kind !== null && !isKnownTunnel(command.kind)) return { ok: false, info: withRoute(await controller.siteInfoFor(origin)) } satisfies TunnelResult
        // A page whose tunnel is its session's (opened through an app's tunnel, or adopted into its session) does not choose here, whatever a popup asks.
        const before = withRoute(await controller.siteInfoFor(origin))
        const ok = before.tunnel?.fixed === undefined && await controller.setTunnel(origin, command.kind)
        return { ok, info: ok ? withRoute(await controller.siteInfoFor(origin)) : before } satisfies TunnelResult
      }
      case 'setSiteAlways':
        // Only the popup of a tab has it (`./site-info-tab-ipc.ts`): a website's own popup keeps its entry with its switches.
        return
      case 'setBrowserTunnel': {
        if (command.kind !== null && !isKnownTunnel(command.kind)) return { ok: false, info: withRoute(await controller.siteInfoFor(origin)) } satisfies TunnelResult
        const ok = controller.setBrowserTunnel(command.kind)
        return { ok, info: withRoute(await controller.siteInfoFor(origin)) } satisfies TunnelResult
      }
      case 'setNodesTunnel': {
        const ok = typeof command.on === 'boolean' && controller.setNodesTunnel(command.on)
        return { ok, info: withRoute(await controller.siteInfoFor(origin)) } satisfies TunnelResult
      }
      case 'setProxyAddress': {
        if (typeof command.text !== 'string') return { ok: false, reason: 'invalid', info: withRoute(await controller.siteInfoFor(origin)) } satisfies ProxyAddressResult
        const saved = controller.setProxyAddress(command.text)
        return { ok: saved === 'ok', ...(saved === 'ok' ? {} : { reason: saved }), info: withRoute(await controller.siteInfoFor(origin)) } satisfies ProxyAddressResult
      }
      case 'testTunnel':
        return isKnownTunnel(command.kind) ? await controller.testTunnel(command.kind) : null
      case 'reload':
        reloadActiveTab()
        return
      case 'setLoadFrom': {
        if (command.row !== null && typeof command.row !== 'string') return false
        const stored = controller.setLoadFrom(origin, command.row)
        // After the reply: the reload closes this popup, which would drop the invoke still waiting.
        if (stored) setImmediate(showChoice)
        return stored
      }
      case 'setCrossCheck': {
        if (typeof command.on !== 'boolean') return false
        const stored = controller.setCrossCheck(origin, command.on)
        if (stored) setImmediate(showChoice)
        return stored
      }
      case 'reviewPermissions':
        if (await controller.reviewPermissions(origin)) reloadActiveTab()
        return
      case 'deleteLocalFile':
        return await controller.deleteLocalFileData(origin)
      case 'openSiteSettings':
        openSettings()
        return
      case 'openTunnelSettings':
        openSettings(command.everywhere === true ? '/tunnels#route-everywhere' : '/tunnels')
        return
      case 'openTunnelPage':
        openTunnelPage(controller, command.kind, openInternal)
        return
      case 'openLoadOrder': {
        const place = parseInternalUrl(LOAD_ORDER_PLACE.url)
        if (place !== null) openInternal(place.page, place.path)
        return
      }
      case 'openExtensions':
        openExtensions()
        return
      case 'openScoreHelp':
        openScoreHelp()
        return
      case 'close':
        // After the reply: this popup's close destroys the webContents, which would drop an invoke still waiting.
        setImmediate(closePopup)
        return
      case 'certificate':
        openCertificate()
        return
      case 'contentHeight':
        if (Number.isFinite(command.height)) onContentHeight(command.height)
        return
    }
  })
}

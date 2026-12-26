// The site-info popover's one door to the broker and loader -- mirrors
// ./permissions.ts's own `PermissionsController` (its header: "nothing
// bypasses PermissionsController") for the per-site surface, kept as a
// sibling rather than folded into that file so neither grows into a
// single god-object covering both the grant list and the per-site
// popover (code-guidelines.md Rule 2).

import type { Manifest } from '../../contracts/index.js'
import { isLocalFileKey, isolationKeyFromUrl, originFromUrl } from '../../broker/policy/origin.js'
import type { SubsystemContext } from '../registry.js'
import { extensionsPath, integrationEntryPath } from '../pages/internal-pages.js'
import { webFetchSlot } from '../registry-web-fetch.js'
import { buildSiteInfo, emptySiteInfo } from './site-info.js'
import { declaredCodeNames } from './declared-code-names.js'
import type { SiteInfo, SiteTunnel, SiteTunnelKind, SiteUpdate } from './site-info.js'
import { proxyUsers, tunnelFor, viewSources } from './site-info-tunnel.js'
import { isOffered, tunnelViews } from './tunnel-views.js'
import { rowSourcesOf } from '../verifier/scheme-claims.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { NO_TABS } from './site-info-tab.js'
import { createTabTunnelController } from './site-info-tab-controller.js'
import { NO_BROWSER } from './site-info-browser.js'
import type { BrowserTunnels } from './site-info-browser.js'
import { createBrowserTunnelController } from './site-info-browser-controller.js'
import type { TabTunnels } from './site-info-tab.js'
import { turnOffCapability, turnOnCapability } from './site-switches.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { keptPrincipal } from '../integrations/held-principal.js'
import { onTheFlyHeldWords } from '../integrations/kept-words.js'
import { bringsRows, carriedIds, chosenRowsFor, codeUseRows, foldUseRows, useFactsOf } from './site-uses.js'
import { standardOffShown } from '../standards/standard-switch.js'
import { siteUseBudgets } from './site-use-budgets.js'
import { accountLabelOf, chooseWalletAddress, revokeAccountSpecific, walletRowsFor, walletSwitched } from './site-wallet-access.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { CodeUseRow } from './site-uses.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import { createSiteTrustReader } from './site-trust-reader.js'
import type { SiteTrustSources } from './site-trust-reader.js'
import { reasonText } from '../../trust/app-update-trust.js'
import { canTunnel } from '../route/site-partition.js'
import { isTemporaryRouteSession } from '../route/leaving-routes.js'
import { parseProxyAddress } from '../settings/proxy-checks.js'
import { extensionNamesForOrigin } from '../extensions/site-reach-runner.js'
import type { ExtensionLister } from '../extensions/site-reach-runner.js'

import type { AppEntry, ProxySetup, SiteInfoController } from './site-info-controller-types.js'
export type { SiteSummary, AppEntry, StorageDeclaration, ProxySetup, SiteInfoController } from './site-info-controller-types.js'
export type { SiteTrustSources } from './site-trust-reader.js'

const NO_ENTRY: AppEntry = { notLetIn: () => undefined, askAgain: async () => true, changed: () => {} }

const NO_PROXY_SETUP: ProxySetup = { address: () => '', save: () => 'refused', test: async () => ({ ok: false, reason: 'no-proxy' }) }

export function createSiteInfoController (ctx: SubsystemContext, trustSources: SiteTrustSources, deleteLocalFile: (key: string) => Promise<boolean> = async () => false, entry: AppEntry = NO_ENTRY, proxySetup: ProxySetup = NO_PROXY_SETUP, tabTunnels: TabTunnels = NO_TABS, browser: BrowserTunnels = NO_BROWSER): SiteInfoController {
  /** `stored`, after telling the person why the store did not keep a choice it refused for a reason of its own: the switch goes back, and without words it would look like nothing happened. */
  function keptOrTold (origin: string, stored: boolean): boolean {
    if (stored) return true
    const why = trustSources.loadChoices?.refusalOf?.(origin)
    if (why !== undefined) ctx.showNotice?.({ title: 'Choice not kept', message: why })
    return false
  }

  // The extensions disclosure (docs/planning/extensions-exploration.md) -- see
  // README.md's Design notes for why this is computed once, ahead of the
  // registered/unregistered branch `siteInfoFor` makes below.
  async function extensionsFor (origin: string): Promise<readonly string[]> {
    const extensions: ExtensionLister | undefined = ctx.extensions
    if (extensions === undefined) return []
    return await extensionNamesForOrigin(extensions, origin, trustSources.hasOwnPartition ?? trustSources.isOriginServedFromCacheSync)
  }

  /** The offer pending for `origin`, in the words the popover shows. */
  function updateFor (origin: string): SiteUpdate | undefined {
    const offer = ctx.appUpdates?.pending(origin)
    if (offer === undefined) return undefined
    return { toCid: offer.toCid, toVersion: offer.toVersion, fromVersion: offer.fromVersion, verified: offer.verified, level: offer.level, reasons: offer.reasons.map((reason) => reasonText(reason, offer)) }
  }

  /** The codes the manifest of an app never let in declares: as the visit that was dismissed or refused read it, else as a registered manifest holds it; none when neither is there. */
  async function declaredCodesOf (origin: string): Promise<readonly string[]> {
    if (ctx.broker === undefined) return []
    try {
      return await declaredCodeNames(ctx.broker, ctx.standards, origin, entry.declaredBy?.(origin))
    } catch {
      return []
    }
  }

  async function siteInfoFor (url: string): Promise<SiteInfo> {
    const info = await builtSiteInfoFor(url)
    const notLetIn = entry.notLetIn(info.origin)
    const codes = notLetIn === undefined ? [] : await declaredCodesOf(info.origin)
    const update = updateFor(info.origin)
    const route = ctx.routes?.hub.state(info.origin)
    const tunnel = tunnelOf(info.origin)
    // What the build's own tunnel is doing is asked only for an origin whose route is on and leaves through it.
    const routedKind = route === undefined || route === 'off' ? undefined : ctx.routes?.hub.kindOf(info.origin)
    const kind = ctx.routes === undefined ? undefined : routedKind ?? ctx.routes.defaultKind()
    const uses = usesFor(info.origin)
    const wallet = await walletRowsFor(info.origin, formatOriginForDisplay(info.origin), uses)
    // The wallet and the limits read a row for every group; the page draws the rows that say the same thing as one.
    return { ...info, uses: foldUseRows(uses), ...(wallet.length === 0 ? {} : { wallet }), chosen: chosenRowsFor(tunnel, pinned() !== undefined), ...(kind === undefined || ctx.routes === undefined ? {} : { tunnelKind: kind, everywhere: ctx.routes.hub.isEverywhere() }), ...(pinned() === undefined ? {} : { tunnelHeld: pinned() as SiteTunnelKind }), ...(notLetIn === undefined ? {} : { notLetIn }), ...(codes.length === 0 ? {} : { notLetInCodes: codes }), ...(update === undefined ? {} : { update }), ...(route === undefined || route === 'off' ? {} : { route }), ...(tunnel === undefined ? {} : { tunnel }) }
  }

  const pinned = (): SiteTunnelKind | undefined => ctx.privateTunnel ?? undefined // the tunnel a private window is held to
  /** How many tabs, in every window, have the person's proxy as their choice. */
  const proxyTabs = (): number => browser.tabs().filter((tab) => tab.choice === 'socks5').length
  const proxyOf = (routes: Parameters<typeof proxyUsers>[0]): SiteTunnel['proxy'] => ({ address: proxySetup.address(), users: proxyUsers(routes, trustSources.isOriginServedFromCacheSync, proxyTabs()) })

  /** The tunnel switches of a website or an installed app; not for a local file or this computer. `lit` is the tunnel the notices are for: the one the page goes through, which a tab's choice can make another than the website's own. */
  function tunnelOf (origin: string, lit?: SiteTunnelKind | null): SiteTunnel | undefined {
    const views = viewSources(ctx)
    return ctx.routes === undefined || views === undefined ? undefined : tunnelFor({ routes: ctx.routes, views, isCachedApp: trustSources.isOriginServedFromCacheSync, proxyAddress: () => proxySetup.address(), proxyTabs, protocolRows: () => ctx.integrations === undefined ? [] : rowSourcesOf(ctx.integrations) }, origin, lit)
  }

  /** An app with a session of its own keeps its own route; one that runs where websites run has a website's. */
  const ownsItsSession = trustSources.hasOwnPartition ?? trustSources.isOriginServedFromCacheSync

  async function setTunnel (origin: string, kind: SiteTunnelKind | null): Promise<boolean> {
    const routes = ctx.routes
    // Only a web origin has an entry: nothing of the shell's own (`orivon://`) ever gets one, whatever the loader says it is.
    if (routes === undefined || originFromUrl(origin) !== origin || (!ownsItsSession(origin) && !canTunnel(origin))) return false
    // A window held to a tunnel keeps every switch where it is (the store refuses it too).
    if (pinned() !== undefined && kind !== pinned()) return false
    const sources = viewSources(ctx)
    if (kind !== null && (routes.routeSwitch.blockedFor(origin, kind) !== undefined || sources === undefined || !isOffered(tunnelViews(sources), kind))) return false
    try {
      await routes.routeSwitch.choose(origin, kind)
    } catch (error) {
      console.error('[site-info] the tunnel of a website could not be switched:', error)
      return false
    }
    return true
  }

  const tabs = createTabTunnelController({ ctx, tabTunnels, isApp: ownsItsSession, websiteTunnel: tunnelOf, extensionsFor, setWebsiteTunnel: setTunnel, proxy: proxyOf })
  const wide = createBrowserTunnelController({ ctx, browser, proxy: proxyOf })

  /**
   * `info` for the tab the popover is about, whose session decides how it goes: a page opened through an app's tunnel (a temporary
   * session) or by an app whose session it was adopted into (a popup) goes through that session's tunnel, whatever its own origin
   * would, and its switches are fixed.
   */
  function inSession (info: SiteInfo, session: object | undefined): SiteInfo {
    const routes = ctx.routes
    if (routes === undefined || session === undefined || info.tunnel === undefined) return info
    const sessionTunnel = routes.controller.tunnelOf(session)
    if (sessionTunnel === 'held') return info
    const sessionKind = sessionTunnel
    // A page of a tunnelled origin in a session that is not pointed at a tunnel yet (the tab is still moving, or the move failed) is not on its tunnel: it is not shown as if it were.
    if (sessionKind === undefined) return info.tunnel.via === null ? info : { ...info, route: 'moving' }
    const temporary = isTemporaryRouteSession(session)
    if (!temporary && sessionKind === info.tunnel.via) return info
    const tunnel: SiteTunnel = { ...info.tunnel, via: sessionKind, following: false, fixed: temporary ? 'temporary' : 'opened', notices: {} }
    return { ...info, tunnelKind: sessionKind, route: temporary ? 'temporary' : 'idle', tunnel, chosen: chosenRowsFor(tunnel, pinned() !== undefined) }
  }

  const budgets = siteUseBudgets(ctx)

  /** What the site holds of the standards, by its grants; none for an address that is no origin, which the broker refuses. */
  function usesFor (origin: string): readonly CodeUseRow[] {
    const broker = ctx.broker
    try {
      // Asked first so that a site holding nothing leaves no state behind, as every page the toolbar looks at is asked.
      if (broker === undefined || !broker.use.hasGrantsSync(origin)) return []
      const standards = ctx.standards
      // The row says a standard is off only when the registry that holds the switch can be read: it is a display, and the broker refuses whatever the row says.
      const off = standards === undefined ? () => false : standardOffShown(standards.view, () => ctx.integrations)
      return codeUseRows(broker.use.granted(origin), standards === undefined ? () => undefined : useFactsOf(standards, origin), (code, group) => standards?.served.of(origin, code, group), budgets.of(origin), off)
    } catch {
      return []
    }
  }

  /** `info` with the integrations the manifest declares that the browser does not have yet. Read from the manifest the broker already holds, so a popover that is only looked at asks no one. */
  function withBrings (info: SiteInfo, manifest: Manifest): SiteInfo {
    const integrations = ctx.integrations
    if (integrations === undefined || (manifest.integrations === undefined && manifest.widgets === undefined)) return info
    const held = new Set([...integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id), ...carriedIds(info.origin, ctx.extensions?.list().map((entry) => entry.source) ?? [])])
    const heldOf = (id: string): string | undefined => {
      const principal = integrationPrincipal(info.origin, id)
      return principal !== null && keptPrincipal(integrations, principal) ? onTheFlyHeldWords(integrations.keptHoldOf(info.origin), integrations.holdsUnreadableId(`${info.origin}#${id}`)) : undefined
    }
    const brings = bringsRows(info.origin, manifest.integrations, held, !integrations.privateSession, manifest.widgets, (id) => accountLabelOf(info.origin, id), heldOf)
    return brings.length === 0 ? info : { ...info, brings }
  }

  async function builtSiteInfoFor (url: string): Promise<SiteInfo> {
    // A local file is its own key; every other address is its web origin.
    const origin = isolationKeyFromUrl(url)
    // No canonical origin (about:, chrome://, a malformed url) -- nothing
    // to show, and no address for `broker` to look anything up under.
    if (origin === null) return emptySiteInfo(url)
    const extensionsOnSite = await extensionsFor(origin)
    const broker = ctx.broker
    if (broker === undefined || !broker.app.isRegisteredSync(origin)) return emptySiteInfo(origin, extensionsOnSite)
    try {
      const [manifest, grants, pickedPaths] = await Promise.all([
        broker.app.manifest(origin),
        broker.app.grants(origin),
        broker.app.pickedPaths(origin)
      ])
      const forced = buildSiteInfo(origin, manifest, grants, pickedPaths, true, trustSources.levelOverrideFor(origin), extensionsOnSite)
      // The score is asked only for a page with a warned row: the toolbar asks for every page it shows.
      const warned = forced.capabilityRows.some((row) => row.warning) || forced.pickedPathRows.some((row) => row.warning)
      if (!warned || trustSources.softeningFor === undefined) return withBrings(forced, manifest)
      return withBrings(buildSiteInfo(origin, manifest, grants, pickedPaths, true, await trustSources.softeningFor(origin), extensionsOnSite), manifest)
    } catch {
      // A registered origin whose manifest read transiently fails -- the
      // same "drop the row rather than throw into a renderer" stance
      // permissions.ts's own describeOrigin takes.
      return emptySiteInfo(origin, extensionsOnSite)
    }
  }

  const trustReader = createSiteTrustReader(() => ctx.loader, trustSources)

  return {
    async siteSummaryFor (url) {
      const info = await siteInfoFor(url)
      return {
        asked: info.asked || /^https?:\/\//.test(info.origin) || isLocalFileKey(info.origin),
        warning: info.capabilityRows.some((r) => r.warning) || info.pickedPathRows.some((r) => r.warning),
        missing: info.notLetIn !== undefined || info.capabilityRows.some((r) => !r.on)
      }
    },

    siteInfoFor,

    inSession,

    withBrowserTunnel: wide.withBrowserTunnel,

    siteTrustFor: trustReader.trustFor,

    servedUnprotectedFor: trustReader.servedUnprotectedFor,

    async storageDeclarationFor (url) {
      const origin = isolationKeyFromUrl(url)
      const broker = ctx.broker
      if (origin === null || broker === undefined || !broker.app.isRegisteredSync(origin)) return null
      let manifest
      try {
        manifest = await broker.app.manifest(origin)
      } catch {
        return null
      }
      const pin = ctx.loader === undefined ? null : await ctx.loader.pinFor(origin)
      return { filesQuotaBytes: manifest.capabilities.fs?.quotaBytes, codeVersion: pin?.version }
    },

    async addIntegration (origin, id, caller) {
      const install = ctx.integrationInstall
      return install === undefined ? { outcome: 'refused', words: 'Adding integrations is not available.' } : await install.addOne(origin, id, caller)
    },

    integrationPathFor (origin, id) {
      const carried = ctx.extensions?.list().find((entry) => entry.source.kind === 'site' && entry.source.origin === origin && entry.source.declarationId === id)
      return carried === undefined ? integrationEntryPath(`${origin}#${id}`) : extensionsPath(`/details?id=${carried.id}`)
    },

    async applyUpdate (origin, cid, caller) {
      const updates = ctx.appUpdates
      return updates === undefined ? { ok: false, reason: 'no such offer' } : await updates.apply(origin, cid, caller)
    },

    setProxyAddress (text) {
      if (ctx.routes === undefined || pinned() !== undefined) return 'refused'
      const address = text.trim()
      return address.length > 300 || parseProxyAddress(address) === undefined ? 'invalid' : proxySetup.save(address)
    },

    tunnelPageOf (key) {
      const sources = viewSources(ctx)
      return sources === undefined ? undefined : tunnelViews(sources).find((view) => view.key === key)?.page
    },

    async testTunnel (kind) {
      return ctx.routes === undefined || pinned() !== undefined ? null : await proxySetup.test(kind)
    },

    tabInfoFor: tabs.tabInfoFor,

    tabShownOrigin: tabs.tabShownOrigin,

    setTabTunnel: tabs.setTabTunnel,

    setSiteAlways: tabs.setSiteAlways,

    setTunnel,

    setBrowserTunnel: wide.setBrowserTunnel,

    setNodesTunnel: wide.setNodesTunnel,

    usesFor,

    useFigures (origin, code, group) {
      try {
        const row = ctx.broker?.use.granted(origin).find((held) => held.code === code && held.group === group)
        if (row === undefined || (row.dailyBudget === undefined && row.throughBudgets === undefined)) return undefined
        return { ...(row.dailyBudget === undefined ? {} : { dailyBudget: row.dailyBudget }), ...(row.throughBudgets === undefined ? {} : { through: row.throughBudgets }) }
      } catch (error) {
        console.error('[site-info] a grant\'s limits could not be read:', error)
        return undefined
      }
    },

    useSwitch (origin, code, group, on, figures) {
      const broker = ctx.broker
      if (broker === undefined) return 'refused'
      if (parseStandardCode(code) === null || !isGroupId(group)) return 'refused'
      try {
        if (!on) {
          broker.use.revoke(origin, code, group)
          walletSwitched(origin, code, group, false)
          return 'ok'
        }
        const plan = broker.use.plan(origin, [code], [group])
        if (plan.codes[0]?.groups.some((candidate) => candidate.id === group) !== true) return 'refused'
        // A grant takes one through figure for a group, and keeps those it already holds: one grant for each.
        const [first, ...more] = figures?.through ?? []
        for (const through of [first, ...more]) {
          broker.use.grant(origin, plan, { decision: 'remembered', groups: [{ code, groups: [group], ...(figures?.dailyBudget === undefined ? {} : { budgets: { [group]: figures.dailyBudget } }), ...(through === undefined ? {} : { through: { [group]: through } }) }] })
        }
        walletSwitched(origin, code, group, true)
        return 'ok'
      } catch (error) {
        console.error('[site-info] a code grant could not be switched:', error)
        return 'refused'
      }
    },

    useBudget: (origin, request) => budgets.set(origin, request, usesFor(origin)),

    revokeAccountSpecific: (origin, declarationId) => revokeAccountSpecific(origin, declarationId),

    async chooseAddress (origin, code, pick) {
      return await chooseWalletAddress(origin, formatOriginForDisplay(origin), code, pick)
    },

    async turnOn (origin, capability, shownPatterns) {
      const broker = ctx.broker
      if (broker === undefined) return 'not-registered'
      const result = await turnOnCapability(broker, origin, capability, shownPatterns)
      entry.changed()
      return result
    },

    async turnOff (origin, capability) {
      const broker = ctx.broker
      if (broker === undefined) return
      if (await turnOffCapability(broker, origin, capability) === 'ok') entry.changed()
    },

    async revokePickedPath (origin, pickId) {
      const broker = ctx.broker
      if (broker === undefined) return
      await broker.revokeUserSelectedPath(origin, pickId)
    },

    forgetWebReads (origin) {
      webFetchSlot.get(ctx)?.forgetSite(origin)
    },

    async deleteLocalFileData (key) {
      return isLocalFileKey(key) ? await deleteLocalFile(key) : false
    },

    async reviewPermissions (origin) {
      if (entry.notLetIn(origin) === undefined) return false
      return await entry.askAgain(origin)
    },

    setLoadFrom (origin, row) {
      return servedByVerifier(origin) && keptOrTold(origin, trustSources.loadChoices?.setFrom(origin, row ?? undefined) === true)
    },

    setCrossCheck (origin, on) {
      return servedByVerifier(origin) && keptOrTold(origin, trustSources.loadChoices?.setCrossCheck(origin, on) === true)
    },

    async afterLoadChoice (origin, front) {
      await trustSources.loadChoices?.workersDropped?.(origin)
      for (const tab of ctx.openTabs?.on(origin) ?? []) {
        if (tab !== front && !tab.isDestroyed()) tab.reload()
      }
    }
  }
}

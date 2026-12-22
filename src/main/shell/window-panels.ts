// The toolbar popovers one window owns: the Available networks list and the
// site-info card, and what they need to open one from the other. Built once per
// window and handed to the overlay host, which closes them with every overlay.
import { app, clipboard, session, webContents, type BaseWindow } from 'electron'
import { deleteLocalFileData } from '../local-files/delete-local-file-data.js'
import { isOriginPinnedSync, isOriginServedFromCacheSync, pinCoverageFor } from '../../loader/electron/serve.js'
import { documentAnswerShown, documentLoads, uncheckedHttpsIn } from '../verifier/document-loads-store.js'
import { installedSources } from '../verifier/installed-sources.js'
import { protocolRowsOfContext } from '../verifier/protocol-trust.js'
import { sourceLevelOf } from '../verifier/source-level.js'
import { loadChoices, loadOrderInUse, provingNodeRowOf, siteWorkersDropped, verifierNameEvidence } from '../verifier/verifier-subsystem.js'
import { hasOwnPartition } from './app-session.js'
import { addressAnswerersFor, addressProvedByFor, readsThroughNodeFor, unprovenAnswerFor } from '../permissions/address-answerers.js'
import { createSiteInfoController } from '../permissions/site-info-controller.js'
import { installedBareWorkerConsent } from '../consent/bare-worker-consent.js'
import type { SiteInfoController } from '../permissions/site-info-controller.js'
import { deliveryLevelOverrideFor, scoreLevelOverrideFor } from '../dev/score-levels.js'
import { softeningFromContext } from '../consent/score-softening.js'
import { localDdocHashFor } from '../dev/local-ddoc.js'
import { nodeWordOf } from '../integrations/node-word.js'
import type { NodeWord } from '../integrations/node-word.js'
import { integrationActionsOf } from '../networks/integration-actions.js'
import { createNetworksPanel } from '../networks/networks-panel.js'
import { extensionsPath, parseInternalUrl } from '../pages/internal-pages.js'
import { createSiteInfoPanel } from '../permissions/site-info-panel.js'
import { browserTunnels, proxySetup } from '../permissions/proxy-setup.js'
import { openWeb3ScoreHelp } from '../marks/web3-score-help.js'
import { openCertificate } from '../auth/certificate-open.js'
import { createWalletPopover } from '../wallet/wallet-popover.js'
import { walletPopoverSource } from '../wallet/wallet-popover-source.js'
import { pageAccess } from '../site-settings/page-access.js'
import { sitePermissions } from '../site-settings/site-permissions-view.js'
import { siteSettingsControllerFor } from '../site-settings/site-settings-runner.js'
import type { SubsystemContext } from '../registry.js'
import type { OverlayHostHandle } from '../overlays/overlay-host.js'
import { extensionPopupPanel } from '../extensions/extension-popup-host.js'
import { restackPanelViews } from '../integration-host/panel-view.js'
import type { ShellServices } from './shell-services.js'
import type { TabManager } from './tabs.js'
import { openFromActiveTab } from './open-from-browser.js'
import { browserTunnelTabs } from './tab-tunnel-facts.js'
import { addressOfTab, openingAddressOf } from './tunnel-popover-tab.js'
import { reloadFromCard } from './reload-from-card.js'
import { firstVisitNow } from '../app-setup/tab-setup-ref.js'
import { announceEntryChange } from '../app-setup/entry-changes.js'

/** The Integrations page's Health view, where an integration that fails or waits for the person is explained. */
const INTEGRATIONS_HEALTH_URL = 'orivon://settings/integrations/health'

export interface WindowPanelsDeps {
  readonly ctx: SubsystemContext
  readonly win: BaseWindow
  readonly services: ShellServices
  readonly tabs: TabManager
  readonly overlays: OverlayHostHandle
  readonly dirname: string
}

export interface WindowPanels {
  readonly networks: ReturnType<typeof createNetworksPanel>
  readonly wallet: ReturnType<typeof createWalletPopover>
  readonly siteInfo: ReturnType<typeof createSiteInfoPanel>
  /** The site-info popover's controller, which the chrome's IPC also reaches. */
  readonly siteInfoController: SiteInfoController
}

/** Whether the tab `id` shows a document of `origin` that an unprotected mount served, or another tab of its session does. */
function documentServedUnprotected (id: number, origin: string): boolean {
  const tab = webContents.fromId(id)
  return tab !== undefined && !tab.isDestroyed() && documentLoads.uncheckedHttpIn(tab, origin)
}

/** Whether the tab `id` shows a document of `origin` that a server sent over HTTPS and nothing checked, or that a node's unproven word chose. Its own document only: another tab's decides nothing for it. */
function documentServedUnchecked (id: number, origin: string): boolean {
  const tab = webContents.fromId(id)
  return tab !== undefined && !tab.isDestroyed() && uncheckedHttpsIn(tab, origin)
}

export function createWindowPanels ({ ctx, win, services, tabs, overlays, dirname }: WindowPanelsDeps): WindowPanels {
  // The site-info popup's own door
  // (site-info-controller.ts's own header). `isOriginServedFromCacheSync`/`pinCoverageFor`/`verifierNameEvidence`
  // are the real implementations `SiteTrustSources` asks for -- injected here
  // rather than imported by the controller itself, so it stays testable
  // against a fake session (that file's own doc).
  // `scoreLevelOverrideFor`/`deliveryLevelOverrideFor` (`../dev/score-levels.ts`)
  // and `localDdocHashFor` (`../dev/local-ddoc.ts`) are developer-only: no-ops
  // outside developer mode.
  const siteInfoController = createSiteInfoController(ctx, { isOriginServedFromCacheSync, isOriginPinnedSync, hasOwnPartition, pinCoverageFor, nameEvidenceFor: verifierNameEvidence, levelOverrideFor: scoreLevelOverrideFor, softeningFor: softeningFromContext(ctx, scoreLevelOverrideFor), deliveryOverrideFor: deliveryLevelOverrideFor, localDdocHashFor, providerVerdictFor: services.scoreProvider.verdictFor, marksFor: services.scoreMarks.lookup, loadChoices: { get: (origin) => loadChoices().get(origin), setFrom: (origin, row) => loadChoices().setFrom(origin, row), setCrossCheck: (origin, on) => loadChoices().setCrossCheck(origin, on), refusalOf: (origin) => loadChoices().refusalOf(origin), order: loadOrderInUse, installedRows: installedSources.rows, workersDropped: siteWorkersDropped }, sourceLevelFor: sourceLevelOf(ctx, services.scoreProvider, protocolRowsOfContext(ctx)), addressAnswerersFor: addressAnswerersFor(ctx, documentAnswerShown), addressProvedByFor: addressProvedByFor(ctx, documentAnswerShown, provingNodeRowOf), unprovenAnswerFor: unprovenAnswerFor(ctx, documentAnswerShown), readsThroughNode: readsThroughNodeFor(ctx), documentServedUnprotected, documentServedUnchecked },
    async (key) => await deleteLocalFileData({ broker: ctx.broker, userDataPath: app.getPath('userData'), clearPartition: async (partition) => { await session.fromPartition(partition).clearData() } }, key),
    // The first visit is built after the windows, so it is read at the moment of use.
    { notLetIn: (origin) => firstVisitNow()?.notLetIn(origin), declaredBy: (origin) => firstVisitNow()?.declaredBy(origin), askAgain: async (origin) => await firstVisitNow()?.askAgain(origin) ?? false, changed: announceEntryChange },
    // The proxy's address is set from the tunnel menu as Settings sets it: through the same store, so it is checked, saved and followed the same way.
    proxySetup(ctx, services.settings),
    // The tunnel popover opened for a tab reads and sets the tab's own choice: the same call a test seam makes, so nothing else decides it.
    { choiceOf: (id) => { const record = tabs.record(id); const address = addressOfTab(tabs.getState(), id, openingAddressOf(tabs)); return record === undefined ? undefined : { choice: record.tunnelChoice, ...(address === undefined ? {} : { address }), ...(record.internalPage == null ? {} : { internal: true }) } }, set: (id, choice) => { tabs.setTunnelChoice(id, choice) } },
    // The Browser-wide panel moves the same three settings Settings does, and lists the tabs of every window that keep a choice of their own.
    browserTunnels(services.settings, () => browserTunnelTabs(services.windows)),
    // The row of a Pear desktop app's program (`bare.worker`) is the consent's, read at the moment of use: the Bare worker subsystem installs it after the windows exist.
    installedBareWorkerConsent)

  // The networks list is a panel inside this window rather than a second one -- ../networks/networks-panel.ts.
  // The card of an integration that does not work has a button into the Integrations page, at its Health view.
  const networks = createNetworksPanel(win, win.contentView, services.networks, dirname, () => tabs.activeWebContents(), () => {
    const health = parseInternalUrl(INTEGRATIONS_HEALTH_URL)
    if (health !== null) tabs.openInternal(health.page, health.path)
  }, integrationActionsOf(ctx), (path) => { tabs.openInternal('report', path) })

  // The wallet popover reads this process's wallet when it is opened: the account, its main addresses and what they hold.
  // The node it waits for is the first row that is on for the code its reads go through, as the row's own health says how it is doing.
  const ethNodeWord = (): NodeWord => nodeWordOf('ETH_NET_0_1', ctx.integrations?.entries() ?? [], ctx.integrationHealth)
  const wallet = createWalletPopover(win, win.contentView,
    walletPopoverSource(ctx, { isPrivate: services.isPrivate, testnets: () => services.settings.get('developer.ethTestnets'), ethNode: ethNodeWord, copy: (text) => { clipboard.writeText(text) } }),
    {
      // Only a page the shell has parses, so an address of a page that is not there opens nothing.
      openPage: (address) => {
        const page = parseInternalUrl(address)
        if (page !== null) tabs.openInternal(page.page, page.path)
      },
      openSettings: () => { tabs.openInternal('settings', '/web3') }
    },
    dirname, () => tabs.activeWebContents())

  const siteInfo = createSiteInfoPanel(
    win, win.contentView, siteInfoController, app.getPath('userData'),
    () => tabs.activeWebContents(),
    () => { reloadFromCard(siteInfo, tabs) },
    // The "Site settings" row, and the tunnel list's links: the popover gives way to a Settings section.
    (path = '/sites') => {
      siteInfo.close()
      tabs.openInternal('settings', path)
    },
    // The extensions disclosure's own "Manage" link: the same
    // close-then-navigate shape as the row above, but to a real page
    // (`tabs.openInternal`), since the Extensions view of Integrations is a full page.
    () => {
      siteInfo.close()
      tabs.openInternal('settings', extensionsPath())
    },
    // The Certificate row: the popover gives way to the certificate viewer of the tab in front.
    () => {
      siteInfo.close()
      openCertificate({ tabs, overlays })
    },
    // Reads the page in front for what it asked, never anything the popover sends.
    sitePermissions({
      controller: siteSettingsControllerFor(services, ctx),
      requested: (origin) => {
        const tab = tabs.activeWebContents()
        return tab !== undefined && pageAccess.originOf(tab) === origin ? pageAccess.entries(tab).map((entry) => entry.kind) : []
      },
      isPrivate: services.isPrivate
    }),
    // "Open <the home an app names>": a new tab at that name, in the tunnel of the tab the popover is about.
    (domain) => {
      siteInfo.close()
      openFromActiveTab(tabs, `https://${domain}/`)
    },
    // A "?" on the Web3 Score page: the page that says what the levels mean, in a new tab.
    () => {
      siteInfo.close()
      openWeb3ScoreHelp(tabs)
    },
    // "Report a problem with this site": a new tab at the address the app's manifest names, in the tunnel of the tab the popover is about.
    (url) => {
      siteInfo.close()
      openFromActiveTab(tabs, url)
    },
    // The "Change the order for every site" link: a page of the shell, which the popover gives way to.
    (page, path) => {
      siteInfo.close()
      tabs.openInternal(page, path)
    },
    dirname
  )

  overlays.adopt(networks, networks.restack)
  overlays.adopt(wallet, wallet.restack)
  overlays.adopt(siteInfo, siteInfo.restack)
  // An extension's popup is a view in this window: lifted above the bars with each state push, never closed by the host.
  const extensionPopup = extensionPopupPanel(win)
  overlays.adopt(extensionPopup, extensionPopup.restack)
  // An integration's panel is a view in this window: lifted above the bars with each state push, never closed by the host.
  overlays.adopt({ close: () => {} }, () => { restackPanelViews(win) })
  return { networks, wallet, siteInfo, siteInfoController }
}

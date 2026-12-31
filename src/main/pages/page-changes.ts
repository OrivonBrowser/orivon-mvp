// What the shell's own pages hear about while open: each store behind them publishes one topic to the pages that show it, and
// what a page kept for an app goes when the app's last grant does. Tied to Electron.
import { onTelemetryChanged } from '../../telemetry/runner.js'
import { FILTER_OFF_SETTING } from '../browsing/score-filter-switch.js'
import { forgetDevicesWhenGrantEnds, forgetIntegrationDevicesWhenGrantEnds } from '../devices/hid-grant-watch.js'
import { throttleChanges } from '../downloads/change-throttle.js'
import { loadOrderFacts, watchLoadOrder } from '../integrations/builtins/loading.js'
import type { SubsystemContext } from '../registry.js'
import { forgetRoutesOfGoneApps } from '../route/forget-watch.js'
import { foundDomains } from '../route/tunnel-domains-subsystem.js'
import { forgetChoicesWhenGrantEnds } from '../scheme-routing/grant-watch.js'
import { answerOfOffer } from '../self-update/updates-domain.js'
import type { ShellServices } from '../shell/shell-services.js'
import type { SiteSettingsController } from '../site-settings/site-settings-controller.js'
import { onVerifierChange, verifierView } from '../verifier/verifier-subsystem.js'
import { watchWallet } from '../wallet/wallet-domain-runner.js'

/** What the start already holds of the context, each published by then. */
export interface PageChangeSources {
  readonly extensions: NonNullable<SubsystemContext['extensions']>
  readonly integrations: NonNullable<SubsystemContext['integrations']>
  readonly health: SubsystemContext['integrationHealth']
  readonly routes: NonNullable<SubsystemContext['routes']>
  readonly siteSettings: SiteSettingsController
  /** Tells the open pages that a row of the integrations changed. */
  readonly integrationsChanged: () => void
}

/** Once per process, after the pages' channel is registered. */
export function announcePageChanges (services: ShellServices, ctx: SubsystemContext, { extensions, integrations, health, routes, siteSettings, integrationsChanged }: PageChangeSources): void {
  for (const source of [extensions.prefs, extensions.commandKeys]) source.onChange(() => { services.internalPages.publish('extensions.changed', undefined, ['settings']) })
  // What the page lists or says of a row follows each of these, the domains found for a proxy included.
  for (const source of [integrations, integrations.grants, services.hidIntegrationDevices, health, foundDomains()]) source?.onChange(integrationsChanged)
  watchWallet(services, ctx)
  // The Scores list shows the switch of `web3.scoreMix` and each provider's block list switch, whoever changed them, and what the browser holds of each list; the AI agent list shows `ai.agent`, the Unpacked view shows `developer.unpackedIntegrations`, and the Tunnel list's path reads the browser's tunnel setting.
  services.settings.onChange((change) => { if (change.key === 'web3.scoreMix' || change.key === 'ai.agent' || change.key === 'developer.unpackedIntegrations' || change.key === 'network.tunnel.everywhere' || change.key === 'network.route.kind' || change.key === FILTER_OFF_SETTING) integrationsChanged() })
  services.scoreFilters.onChange(integrationsChanged)
  onVerifierChange(() => { services.internalPages.publish('web3.changed', verifierView(), ['settings']) })
  watchLoadOrder(integrations, () => { services.internalPages.publish('web3.loadOrder', loadOrderFacts(integrations.entries(), integrations.revocationOf), ['settings']) })
  // Reaches 'import' too, whose history box follows 'history.remember'.
  services.settings.onChange((change) => { services.internalPages.publish('settings.changed', change, ['settings', 'import']) })
  // An app's route switch is on its card in Apps: it follows the switch itself, and whether there is a proxy to turn it on for.
  routes.hub.onChange(() => { services.internalPages.publish('apps.changed', undefined, ['settings']); services.internalPages.publish('route.changed', undefined, ['settings']) })
  for (const listen of [(listener: () => void) => routes.onActiveTunnelChange(listener), (listener: () => void) => health?.onChange(listener)]) listen(() => { services.internalPages.publish('route.changed', undefined, ['settings']) })
  services.settings.onChange((change) => { if (change.key === 'network.route.proxy' || change.key === 'network.route.kind') services.internalPages.publish('apps.changed', undefined, ['settings']) })
  services.searchEngines.onChange(() => { services.internalPages.publish('searchEngines.changed', undefined, ['settings']) })
  services.ownNames.onChange(() => { services.internalPages.publish('ownNames.changed', undefined, ['settings']) })
  // A release found by the background look reaches an open Settings too, not only the one its own Check now found.
  services.browserUpdate.onChange((offer) => { services.internalPages.publish('updates.changed', answerOfOffer(offer), ['settings']) })
  services.browserUpdate.auto.onChange(() => { services.internalPages.publish('updates.auto', services.browserUpdate.auto.view(), ['settings']) })
  services.shortcuts.onChange(() => { services.internalPages.publish('shortcuts.changed', services.shortcuts.rows(), ['settings']) })
  // Every grant/revoke, from every surface (install, the site-info popover, a
  // dev-grant test seam, the Apps list's own revoke), lands through the
  // broker's four mutators -- see grant-events.ts's own header for why
  // hooking those is the whole mechanism. Undefined only before the broker
  // subsystem runs, which is always before this function is ever called.
  // Origin-keyed, not session-keyed: fires the same way for a cache-served
  // app's own partition and a granted-without-install app sharing
  // session.defaultSession (see `appSessions` above for that split).
  ctx.broker?.onGrantsChanged(() => { services.internalPages.publish('apps.changed', undefined, ['settings']) }, 'internal-pages')
  // The History page cares about every change, titles included; Settings'
  // Privacy section shows only a count, which a title update never changes
  // (history-service.ts's own `HistoryChange`) -- a retitling page (a tab's
  // own document.title, which a site may set as often as it likes) must
  // never itself keep redrawing a section that has nothing new to show.
  services.history.onChange((change) => {
    services.internalPages.publish('history.changed', undefined, ['history'])
    if (change !== 'titled') services.internalPages.publish('privacy.changed', undefined, ['settings'])
  })
  services.bookmarks.onChange(() => { services.internalPages.publish('bookmarks.changed', undefined, ['bookmarks']) })
  services.closedTabs.onChange(() => { services.internalPages.publish('history.closed', undefined, ['history']) })
  services.downloads.onChange(throttleChanges((change) => { services.internalPages.publish('downloads.changed', change, ['downloads']) }))
  services.zoomStore.onChange(() => { services.internalPages.publish('privacy.changed', undefined, ['settings']) })
  siteSettings.onChange(() => { services.internalPages.publish('sites.changed', undefined, ['settings']) })
  // An approval or a forgotten device changes an app's card and a site's row alike.
  services.hidDevices.onChange(() => {
    services.internalPages.publish('apps.changed', undefined, ['settings'])
    services.internalPages.publish('sites.changed', undefined, ['settings'])
  })
  if (ctx.broker !== undefined) forgetDevicesWhenGrantEnds(ctx.broker, services.hidDevices)
  if (ctx.broker !== undefined && ctx.integrations !== undefined) forgetIntegrationDevicesWhenGrantEnds(ctx.integrations, services.hidIntegrationDevices, ctx.broker)
  if (ctx.broker !== undefined) forgetChoicesWhenGrantEnds(ctx.broker, services.schemeChoices)
  if (ctx.broker !== undefined) forgetRoutesOfGoneApps(ctx.broker, routes)
  // The app a kind of link opens in is part of its card in Apps.
  services.schemeChoices.onChange(() => { services.internalPages.publish('apps.changed', undefined, ['settings']) })
  services.passwords.onChange(() => { services.internalPages.publish('passwords.changed', undefined, ['settings']) })
  services.profiles.onChange(() => { services.internalPages.publish('profiles.changed', undefined, ['settings', 'profiles']) })
  // Never fires in a private session: telemetry never runs there, and
  // telemetry-domain.ts's own isPrivate guard makes every change unreachable.
  if (!services.profiles.isPrivate) {
    onTelemetryChanged(() => { services.internalPages.publish('usage.changed', undefined, ['settings']) })
  }
}

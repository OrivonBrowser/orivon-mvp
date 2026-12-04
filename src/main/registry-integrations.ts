// The integrations' published services: the ten fields of `SubsystemContext` that the integrations, standards and catalogue subsystems fill. Split from registry.ts, which lists the rest. Tied to Electron through the context it extends; imports nothing from electron at runtime.
import type { SubsystemContext } from './registry.js'
import type { StandardsService } from './standards/standards-service.js'
import type { DashboardService } from './newtab/dashboard-service.js'
import type { NewTabWidgets } from './newtab/newtab-widgets.js'
import type { BuiltinHealth } from './integrations/builtin-health.js'
import type { IntegrationHost } from './integration-host/integration-host-subsystem.js'
import type { CatalogueService } from './integrations/catalogue-service.js'
import type { IntegrationInstall } from './integrations/integration-install.js'
import type { IntegrationsService } from './integrations/integrations-service.js'
import type { OnTheFly } from './integrations/on-the-fly.js'
import type { PreinstalledAdd } from './integrations/preinstalled-adds.js'
import type { LibraryStore } from './libraries/library-store.js'
import { createPublishedSlot } from './published-slot.js'

export interface IntegrationsContext {
  /**
   * The standards of this process (`./standards/`): the registry of modules, the router that sends a call of a code to
   * its provider, the tracker of calls waiting, the providers and their connection levels. Published by
   * `standardsSubsystem`, which is critical (an official module that differs from its pin must stop the launch) and
   * listed above the broker, so that what the broker is given from it exists first.
   */
  readonly standards: StandardsService | undefined
  /**
   * The registry of this profile's integrations (`./integrations/`): the built-ins and the installed integrations in the
   * person's order, and what they accepted for each. Published by `integrationsSubsystem`, which is listed below the
   * loader; a private session's holds only the built-ins it allows and the copies the person allowed, and keeps its
   * changes in memory. A reader treats `undefined` as routine early in startup.
   */
  readonly integrations: IntegrationsService | undefined
  /**
   * What adds and removes the integrations a site offers: reads the site, checks it, asks the person once and writes (`./integrations/install-runner.ts`).
   * Published by `integrationInstallSubsystem`, listed below the loader, the broker and the integrations; a reader treats `undefined` as routine early in startup.
   */
  readonly integrationInstall: IntegrationInstall | undefined
  /** The pool of sealed hosts (`./integration-host/`) and how long each lives: starts one on demand or, for an integration with Background execution, with the browser; sleeps an idle one; ends one before its integration is removed. Published by `integrationHostSubsystem`; `undefined` is an integration with no host. */
  readonly integrationHost: IntegrationHost | undefined
  /** Who provides a code, record type or namespace, matched on this computer against the catalogue feeds (`./integrations/catalogue-service.ts`). Published by `catalogueSubsystem`; a reader treats `undefined` as no catalogue. */
  readonly catalogue: CatalogueService | undefined
  /**
   * What each row of the registry reports about itself: working, starting, needs setup or failing. Published once the
   * settings are read (`../main/networks/builtins-runner.ts`), as it reads them and the nodes; a reader treats `undefined`
   * as a row with nothing to report.
   */
  readonly integrationHealth: BuiltinHealth | undefined
  /** What a fresh tab opens: Orivon's new tab or the dashboard the person chose (`./newtab/`). Published by `dashboardSubsystem`; a reader treats `undefined` as Orivon's new tab. */
  readonly dashboard: DashboardService | undefined
  /** What Orivon's own new tab asks about the widgets the person added (`./newtab/newtab-widgets.ts`). Published by the shell installer for widgets once the window registry exists; a reader treats `undefined` as no widgets. */
  readonly newTabWidgets: NewTabWidgets | undefined
  /**
   * The integrations a site runs for itself alone, with no install (`./integrations/on-the-fly.ts`): what the sheet offers, what the person chose,
   * the hosts that run while the site has a page, and what Delete and Clear data forget. Published by `onTheFlySubsystem`; a reader treats `undefined` as none.
   */
  readonly onTheFly: OnTheFly | undefined
  /** Where the sites the build adds at a profile's first start are added from, and which declarations: what a choice a profile held under an older name is read against. Published by `integrationInstallSubsystem` before it adds them; a reader treats `undefined` as none. */
  readonly preinstalledAdds: readonly PreinstalledAdd[] | undefined
  /** The shared copies of libraries (`./libraries/`). Published by `librariesSubsystem`, which is listed above the loader; a private session has none, and a reader treats `undefined` as no store. */
  readonly libraries: LibraryStore | undefined
}

export const integrationsSlot = createPublishedSlot<IntegrationsService>('integrations', 'a second one would hold a second registry of the person\'s integrations, and a change made to one would not reach what the other keeps')
export const integrationInstallSlot = createPublishedSlot<IntegrationInstall>('integrationInstall', 'a second one would keep a second line of installs, and two of them could add the same integration at once')
export const integrationHostSlot = createPublishedSlot<IntegrationHost>('integrationHost', 'a second one would run a second set of hosts, so the memory budgets of the hosts and the end of a host before its integration is removed would each cover only part of them')
export const catalogueSlot = createPublishedSlot<CatalogueService>('catalogue', 'a second one would read the feeds again and offer entries the first never matched')
export const integrationHealthSlot = createPublishedSlot<BuiltinHealth>('integrationHealth', 'a second one would report a row working that the first reports needing setup')
export const dashboardSlot = createPublishedSlot<DashboardService>('dashboard', 'a second one would choose another page for a new tab, so the tab and the page that explains why it fell back would disagree')
export const newTabWidgetsSlot = createPublishedSlot<NewTabWidgets>('newTabWidgets', 'a second one would place the widgets with a second host, so a widget could show twice in one new tab')
export const onTheFlySlot = createPublishedSlot<OnTheFly>('onTheFly', 'a second one would remember a second set of choices and run a second set of hosts, so a site\'s integration could answer from one while Delete forgot the other')
export const preinstalledAddsSlot = createPublishedSlot<readonly PreinstalledAdd[]>('preinstalledAdds', 'a second list would read a held choice against sites the build does not add')
export const librariesSlot = createPublishedSlot<LibraryStore>('libraries', 'a second one would keep a second index of the shared copies, and a copy removed from one would still be served by the other')
export const standardsSlot = createPublishedSlot<StandardsService>('standards', 'a second one would hold a second registry and a second set of providers, and a call could be answered by a provider the person never ordered')

/** The one sanctioned way to set `ctx.standards` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishStandards (ctx: SubsystemContext, standards: StandardsService): void {
  standardsSlot.publish(ctx, standards)
}

/** The one sanctioned way to set `ctx.integrationHost` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrationHost (ctx: SubsystemContext, host: IntegrationHost): void {
  integrationHostSlot.publish(ctx, host)
}

/** The one sanctioned way to set `ctx.integrations` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrations (ctx: SubsystemContext, integrations: IntegrationsService): void {
  integrationsSlot.publish(ctx, integrations)
}

/** The one sanctioned way to set `ctx.integrationInstall` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrationInstall (ctx: SubsystemContext, install: IntegrationInstall): void {
  integrationInstallSlot.publish(ctx, install)
}

/** The one sanctioned way to set `ctx.catalogue` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishCatalogue (ctx: SubsystemContext, catalogue: CatalogueService): void {
  catalogueSlot.publish(ctx, catalogue)
}

/** The one sanctioned way to set `ctx.onTheFly` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishOnTheFly (ctx: SubsystemContext, onTheFly: OnTheFly): void {
  onTheFlySlot.publish(ctx, onTheFly)
}

/** The one sanctioned way to set `ctx.integrationHealth` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishIntegrationHealth (ctx: SubsystemContext, health: BuiltinHealth): void {
  integrationHealthSlot.publish(ctx, health)
}

/** The one sanctioned way to set `ctx.dashboard` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishDashboard (ctx: SubsystemContext, dashboard: DashboardService): void {
  dashboardSlot.publish(ctx, dashboard)
}

/** The one sanctioned way to set `ctx.newTabWidgets` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishNewTabWidgets (ctx: SubsystemContext, widgets: NewTabWidgets): void {
  newTabWidgetsSlot.publish(ctx, widgets)
}

/** The one sanctioned way to set `ctx.preinstalledAdds` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishPreinstalledAdds (ctx: SubsystemContext, adds: readonly PreinstalledAdd[]): void {
  preinstalledAddsSlot.publish(ctx, adds)
}

/** The one sanctioned way to set `ctx.libraries` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishLibraries (ctx: SubsystemContext, libraries: LibraryStore): void {
  librariesSlot.publish(ctx, libraries)
}

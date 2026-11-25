// The published functions behind `orivon.integrations.installed`, `orivon.integrations.install` and `orivon.app.clientId`: fields of `SubsystemContext` read live.
// Split from registry.ts, which lists the rest. Tied to Electron through the context it extends; imports nothing from electron at runtime.
import type { InstallHost } from '../broker/transport/ipc-validation.js'
import type { InstalledPackage } from '../contracts/index.js'
import type { SubsystemContext } from './registry.js'
import { createPublishedSlot } from './published-slot.js'

export interface BrowserReadsContext {
  /** The packages installed in this browser, built-ins included, for `orivon.integrations.installed`. Published by `browserReadsSubsystem`. */
  readonly installedIntegrations: (() => Promise<readonly InstalledPackage[]>) | undefined
  /** This computer's id for an origin, for `orivon.app.clientId`: rejects `unavailable` while usage statistics are off. Published by `browserReadsSubsystem`. */
  readonly clientId: ((origin: string) => Promise<string>) | undefined
  /** What `orivon.integrations.install` reaches (`./page-install/`): the sheet, the rules and the install. Published by `pageInstallSubsystem`. */
  readonly installHost: InstallHost | undefined
}

export const installedIntegrationsSlot = createPublishedSlot<() => Promise<readonly InstalledPackage[]>>('installedIntegrations', 'a second one would answer a page from a second reading of the registry, and two pages could be told different lists')
export const clientIdSlot = createPublishedSlot<(origin: string) => Promise<string>>('clientId', 'a second one would derive a second id for the same origin, and a page could tell the two apart')
export const installHostSlot = createPublishedSlot<InstallHost>('installHost', 'a second one would keep a second count of dismissals and a second sheet per tab, and a page could ask past either limit')

/** The one sanctioned way to set `ctx.installedIntegrations` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishInstalledIntegrations (ctx: SubsystemContext, installed: () => Promise<readonly InstalledPackage[]>): void {
  installedIntegrationsSlot.publish(ctx, installed)
}

/** The one sanctioned way to set `ctx.clientId` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishClientId (ctx: SubsystemContext, clientId: (origin: string) => Promise<string>): void {
  clientIdSlot.publish(ctx, clientId)
}

/** The one sanctioned way to set `ctx.installHost` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishInstallHost (ctx: SubsystemContext, host: InstallHost): void {
  installHostSlot.publish(ctx, host)
}

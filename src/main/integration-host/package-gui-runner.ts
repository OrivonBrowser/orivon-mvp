// The `packageGui` domain over the running browser: the registry and the names its sites hold, the catalogues, the install question and the hosts, each read when the page asks, as the install, the catalogues and the hosts
// are published once the pages start. The channels of the hosts are handed in by the composition (`channels`): this file never reaches the standards.
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import { packageFacts } from '../integrations/detail-deps.js'
import { packageGuiDomain } from '../integrations/package-gui-domain.js'
import { packageCommands } from '../integrations/package-commands.js'
import { packageGuiOpened } from '../integrations/package-use.js'
import { dialogCallerFor } from '../install/dialog-caller.js'
import { liveOriginsOf, nameOfOrigin } from '../integrations/package-names.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import type { SubsystemContext } from '../registry.js'
import type { ShellServices } from '../shell/shell-services.js'
import { createPackageGui } from './package-gui.js'
import type { PackageGuiChannels, PackageGuiHost } from './package-gui.js'
import { pinHolds } from './package-gui-page.js'

/** The topic a page hears when the package page it drew ended by itself, with the id of its tab's page. */
export const PACKAGE_GUI_STOPPED = 'packageGui.stopped'

export function packageGuiDomainFor (ctx: SubsystemContext, services: Pick<ShellServices, 'windows' | 'internalPages'>, channels: PackageGuiChannels): InternalDomain {
  const { integrations } = ctx
  if (integrations === undefined) throw new Error('packageGuiDomainFor requires ctx.integrations -- check integrationsSubsystem\'s position in subsystems.ts')
  const facts = packageFacts(ctx)
  const names = (): typeof facts.names => facts.names
  let host: PackageGuiHost | undefined
  const gui = (): PackageGuiHost | undefined => {
    const hosts = ctx.integrationHost
    const routes = ctx.routes
    if (hosts === undefined || routes === undefined) return undefined
    host ??= createPackageGui({
      integrations,
      names,
      windows: services.windows,
      // The store the hosts and the dashboard's sessions read the pinned bundles from.
      holds: pinHolds(nodeLoaderStorageIn(bundlesRoot(ctx.app.getPath('userData')))),
      dashboard: () => ctx.dashboard,
      start: hosts.start,
      tunnelOf: (target) => routes.controller.tunnelOf(target),
      stopped: (owner) => { services.internalPages.publish(PACKAGE_GUI_STOPPED, { view: owner.id }, ['package-gui']) },
      opened: packageGuiOpened,
      channels,
      showsSites: (principal) => ctx.broker?.embed.originsSync(principal) !== undefined,
      links: {
        connectPatterns: (principal) => ctx.broker?.app.grantedPatternsSync(principal, 'https.connect'),
        ownPorts: (principal) => {
          const app = ctx.broker?.app
          if (app === undefined) return new Set()
          const others = app.listenedByOthersSync(principal)
          return new Set([...app.listenPortsSync(principal)].filter((port) => !others.has(port)))
        }
      }
    })
    return host
  }
  return packageGuiDomain({
    packages: packageCommands(integrations, facts, { iconsOf: async (entries) => await ctx.integrationInstall?.icons.urlsFor(entries) ?? new Map() }),
    candidatesFor: async (name) => await ctx.catalogue?.candidates({ package: name }) ?? [],
    installFrom: async (address, caller) => {
      const install = ctx.integrationInstall
      if (install === undefined) return { ok: false, reason: 'unavailable' }
      return await install.installFrom(address, dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never)))
    },
    nameHeldBy: (origin) => liveOriginsOf(integrations).has(origin) ? nameOfOrigin(names(), origin) : undefined,
    gui
  })
}

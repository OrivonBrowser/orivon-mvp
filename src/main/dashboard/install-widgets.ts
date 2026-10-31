// Wires the widgets once the shell exists: the host that shows them over the tab that places them, WIDGETS_0_1, which a page
// places them through, and what Orivon's own new tab asks (`ctx.newTabWidgets`), which places them through the same host. The
// host needs the window registry, which exists only after the subsystems have started.
import { publishNewTabWidgets } from '../registry.js'
import type { SubsystemContext } from '../registry.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { createNewTabWidgets } from './newtab-widgets.js'
import { addedWidgets } from './widget-entries.js'
import { createWidgetHost } from './widget-host.js'
import { createWidgetsProvider } from './widget-provider.js'

export const installWidgets: ShellInstaller = {
  name: 'widgets',
  install (_app, services, ctx: SubsystemContext) {
    const { integrations, standards } = ctx
    if (integrations === undefined || standards === undefined) return
    const widgets = (): ReturnType<typeof addedWidgets> => addedWidgets(integrations.entries(), integrations.privateSession)
    const host = createWidgetHost({ windows: services.windows, broker: () => ctx.broker, widgets, onWidgetsChanged: integrations.onChange })
    standards.providers.add(createWidgetsProvider({ widgets, placer: host, partiesOf: (context) => standards.router.partiesOf(context) }), { core: true })
    publishNewTabWidgets(ctx, createNewTabWidgets({ widgets, placer: host, integrations, remove: async (id) => await ctx.integrationInstall?.remove(id) }))
  }
}

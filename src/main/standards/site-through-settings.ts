// The site panel's lines for what a site used through an integration, wired to this process: the broker's figures, the standards that say which
// integrations answer what the site holds, and the module titles. Both are read at each call, because they are published after the pages start.
import type { SubsystemContext } from '../registry.js'
import { answeringIntegrations } from './answering-integrations.js'
import { throughSettings } from './budget-rows.js'
import type { ThroughSettings } from './budget-rows.js'

export function siteThroughSettings (ctx: Pick<SubsystemContext, 'broker' | 'standards'>): ThroughSettings {
  return throughSettings(
    () => ctx.broker,
    (code) => ctx.standards?.view.describe(code)?.title,
    (site) => ctx.standards === undefined ? [] : answeringIntegrations(ctx.standards, (origin) => ctx.broker?.use.granted(origin) ?? [])(site)
  )
}

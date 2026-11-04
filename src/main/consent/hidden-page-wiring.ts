// `./hidden-page-caller.ts` over the running browser: the hidden pages are the child hosts this process built
// (`../children/child-host.ts`), and a site's tab is the first of its live tabs (`ctx.openTabs`), the one in front first. A widget's
// page (`../dashboard/widget-pages.ts`) belongs to no tab, so it is refused instead.
import { isChildHostFor } from '../children/child-host.js'
import { isWidgetPage } from '../dashboard/widget-pages.js'
import { dialogCallerFor } from '../install/dialog-caller.js'
import type { SubsystemContext } from '../registry.js'
import { inSiteTab } from './hidden-page-caller.js'
import type { DialogCaller } from './request-grant.js'

/** Where a question from a caller is drawn: both `ctx.openTabs` and `ctx.windowForSender` are published once the shell exists, so they are read at the moment of the question. */
export function inSiteTabOf (ctx: SubsystemContext): (origin: string, caller: DialogCaller) => DialogCaller | undefined {
  return inSiteTab<DialogCaller>({
    isHidden: (contents, origin) => isChildHostFor(contents as Parameters<typeof isChildHostFor>[0], origin),
    noTab: isWidgetPage,
    tabCaller: (origin) => {
      const tab = ctx.openTabs?.on(origin)[0]
      return tab === undefined ? undefined : { ...dialogCallerFor(tab, (sender) => ctx.windowForSender?.(sender as never)), id: tab }
    }
  })
}

// The platform's page-side scripts, in the order they run: the core first, then the namespaces built with it.
import { actionsWorld } from './actions.js'
import { coreWorld } from './core.js'
import { localWorld } from './local.js'
import { menusWorld } from './menus.js'
import { runtimeWorld } from './runtime.js'
import { servicesWorld } from './services.js'
import { tabsWorld } from './tabs.js'
import { urlFiltersWorld } from './url-filters.js'

export const PLATFORM_WORLD_APIS: ReadonlyArray<() => void> = [
  coreWorld,
  urlFiltersWorld,
  actionsWorld,
  menusWorld,
  runtimeWorld,
  tabsWorld,
  servicesWorld,
  localWorld
]

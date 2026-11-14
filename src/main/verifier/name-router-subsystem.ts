// Feeds the name router and the address schemes' claims from the registry of integrations, as soon as the registry exists. What the browser reads at
// start (the loader serving an app allowed before a restart again, before any tab can ask for it) asks which names are on the integration path, and
// the router answers `engine` for every name until it is fed. Tied to Electron through the subsystem list it sits in.
import type { Subsystem } from '../registry.js'
import { followNamesFrom } from './name-router-feed.js'

export const nameRouterSubsystem: Subsystem = {
  name: 'name-router',
  afterReady: (ctx) => { if (ctx.integrations !== undefined) followNamesFrom(ctx.integrations) }
}

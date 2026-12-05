// Gives the name router its first table, from the registry of integrations, before anything that reads it starts: the route composes every session's first
// setting from it, the verifier host is told its paths when it starts, and the loader serves an app allowed before a restart again by the path its name takes.
// A router nothing has fed puts every name on the engine path, which for a name the person gave to an integration is the computer's DNS or proxy. When the
// registry cannot be read the table is the closed one: every name on the integration path with nothing to answer it, until a table comes. Tied to Electron
// through the subsystem list it sits in.
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { setNameRouterReader } from '../diagnostics/name-router-hook.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { foundDomains } from '../route/tunnel-domains-subsystem.js'
import { followNamesFrom } from './name-router-feed.js'
import { PENDING_RESOLVERS } from './pending-resolvers.js'
import { nameRouterFeedDelayMs, noteNameRouterFed, startNameRouterProbe } from './name-router-test-seam.js'

function feed (ctx: SubsystemContext): void {
  // A report reads the table whichever it is, the closed one included.
  setNameRouterReader(() => NAME_ROUTER.snapshot())
  try {
    if (ctx.integrations === undefined) throw new Error('the registry of integrations did not start')
    followNamesFrom(ctx.integrations, foundDomains(), PENDING_RESOLVERS)
  } catch (error) {
    console.error('[name-router] the registry of integrations could not be read, so the name router is closed:', error)
    NAME_ROUTER.failClosed()
    noteProblem({ area: 'names', code: 'registry-unread', summary: 'Orivon could not read which names the integrations carry, so it opens no name until it can.' })
  }
  noteNameRouterFed()
}

export const nameRouterSubsystem: Subsystem = {
  name: 'name-router',
  afterReady: (ctx) => {
    const delayMs = nameRouterFeedDelayMs()
    if (delayMs === 0) {
      feed(ctx)
      return
    }
    // A test build holds the table back, with requests made meanwhile, so that what the route does while it waits can be seen.
    startNameRouterProbe()
    setTimeout(() => { feed(ctx) }, delayMs)
  }
}

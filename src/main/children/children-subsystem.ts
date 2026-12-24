// Registers ADR-0046 into the running app: the page tracker watches every
// real page from the moment the process starts, and the one channel a
// tab's preload asks on to reach its app's child host.

import { app, ipcMain, session } from 'electron'
import type { WebContents } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { CHILD_HOST_CONNECT_CHANNEL } from '../channels.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { joinProfile } from '../route/profile-guests.js'
import { profilePartitionFor } from '../route/site-partition.js'
import { ensureSiteSession } from '../route/site-routes.js'
import { wayForWork, wayOfPage } from '../sessions/page-way.js'
import { childRequestsFor } from './child-requests.js'
import { createChildHostPool } from './child-host.js'
import { createPageTracker } from './page-tracker.js'
import type { PageTracker } from './page-tracker.js'
import { watchPages } from './watch-pages.js'
import { createChildHostRegistry } from './registry.js'
import { isIntegrationHost } from '../integration-host/host-view.js'
import { quitHeld } from '../shell/closing/quit-gate.js'

/** The live pages of every origin in this process, fed from the real windows once this subsystem has started: what ends a site's own integration with the site's last page. */
export const pageTracker: PageTracker = createPageTracker()

let shared: PageTracker | undefined

/** The one page tracker of this process, for whatever else must end with an app's last page; undefined until this subsystem has started. */
export function sharedPageTracker (): PageTracker | undefined {
  return shared
}

export const childrenSubsystem: Subsystem = {
  name: 'children',
  afterReady: (ctx: SubsystemContext) => {
    const getBroker = (): Broker => {
      if (ctx.broker === undefined) throw new Error('children subsystem requires ctx.broker -- check its position in subsystems.ts')
      return ctx.broker
    }

    shared = pageTracker
    watchPages(app, pageTracker, isIntegrationHost)
    // Counted apart, by way: the children of a page end with the last page that leaves as it does, and everything else with the last page of the origin.
    const tracker = createPageTracker()
    watchPages(app, tracker, isIntegrationHost, wayOfPage)

    const pool = createChildHostPool(getBroker, {
      // The host confines WebRTC itself (child-host.ts), so only its proxy is the route's to set.
      prepare: async (origin, way, hostSession) => {
        if (way === 'own') { await ctx.routes?.controller.prepare(origin, hostSession, { webrtc: false }); return }
        if (way === 'unknown' || ctx.routes === undefined) throw new Error('nothing says how this page leaves, so no child is started for it')
        await joinProfile(ctx.routes.controller, way, hostSession, false)
      },
      answerFor: (origin, way) => childRequestsFor(origin, way, getBroker(), {
        profileSession: (tunnel, site) => {
          const partition = profilePartitionFor(tunnel, site)
          ensureSiteSession(partition, false)
          return session.fromPartition(partition)
        },
        isRouted: (site) => ctx.routes?.hub.isRouted(site) === true
      }),
      routeNow: (origin, way) => way !== 'own' ? way : ctx.routes === undefined || ctx.routes.hub.isApp(origin) ? 'the app\'s own' : ctx.routes.hub.kindOf(origin) ?? 'none'
    })
    const registry = createChildHostRegistry(getBroker, pool, tracker, () => ctx.senderAttributed, (sender, origin) => wayForWork(ctx, sender as WebContents, origin))
    // A host's session is pointed for the route its page had. An app's is pointed again by the routes themselves; that of a website
    // that follows the browser onto a tunnel, or off it, is closed with its children, and the next child starts on the new route.
    ctx.routes?.hub.onChange(() => { pool.closeRerouted().catch((error: unknown) => { console.error('[children] closing the child processes of a changed route failed:', error) }) })

    // F5: an uncaught rejection here reaches index.ts's own
    // `unhandledRejection` handler, which is `app.exit(1)` -- the whole
    // browser, for a failure as ordinary as the host's first document load
    // losing a race with the app quitting. `registry.connect` itself never
    // rejects for anything a page could trigger (README.md's own sender
    // check), only for a build or a delivery that failed.
    ipcMain.on(CHILD_HOST_CONNECT_CHANNEL, (event) => {
      registry.connect(event).catch((error: unknown) => { console.error('[children] a child-host connect failed', error) })
    })
    // Every host this process ever opened, whatever origin: nothing may
    // outlive the process (ADR-0046's own scope is one running app).
    app.on('before-quit', () => { if (!quitHeld()) void registry.closeAll().catch((error: unknown) => { console.error('[children] close all failed:', error) }) })
  }
}

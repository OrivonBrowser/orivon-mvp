// Publishes what a page may read of the browser once it holds the grant: which packages are installed, and this browser's id for the site. The
// grant is the broker's check (`broker/transport/dispatch/`); this answers only once it has passed. Both functions read the running browser when
// they are called, so the order of this entry in `subsystems.ts` decides nothing.
import { parsePinRecord } from '../../broker/policy/pin.js'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { liveInstallId } from '../../telemetry/runner.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import { packageFacts } from '../integrations/detail-deps.js'
import type { Subsystem } from '../registry.js'
import { publishClientId, publishInstalledIntegrations } from '../registry-browser-reads.js'
import { createClientIdLookup } from './client-id.js'
import { listInstalled } from './installed-list.js'

export const browserReadsSubsystem: Subsystem = {
  name: 'browser-reads',
  afterReady: (ctx) => {
    publishInstalledIntegrations(ctx, async () => {
      const { integrations } = ctx
      if (integrations === undefined) return []
      const facts = packageFacts(ctx)
      // The pin the integrations' own store holds for the offering site, never the site's own app pin: an install does not write that one.
      const bundles = nodeLoaderStorageIn(bundlesRoot(ctx.app.getPath('userData')))
      return await listInstalled({
        entries: integrations.entries(),
        names: facts.names,
        protocols: facts.protocols,
        pinOf: async (origin) => parsePinRecord(await bundles.readPin(origin).catch(() => undefined))
      })
    })
    publishClientId(ctx, createClientIdLookup(liveInstallId))
  }
}

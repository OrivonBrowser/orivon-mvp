// Publishes what a page may read of the browser once it holds the grant: which packages are installed, and this computer's id for the site. The
// grant is the broker's check (`broker/transport/dispatch/`); this answers only once it has passed. Both functions read the running browser when
// they are called, so the order of this entry in `subsystems.ts` decides nothing.
import { parsePinRecord } from '../../broker/policy/pin.js'
import { nodeLoaderStorageIn } from '../../loader/cache/node-storage.js'
import { BUILTIN_ADDRESSES, BUILTIN_PROTOCOLS } from '../../protocols/builtin.js'
import { liveInstallId } from '../../telemetry/runner.js'
import { offeringSite } from '../../integrations/claimed-schemes.js'
import { bundlesRoot } from '../integrations/bundle-folder.js'
import type { Subsystem } from '../registry.js'
import { publishClientId, publishInstalledIntegrations } from '../registry-browser-reads.js'
import { createClientIdLookup } from './client-id.js'
import { listInstalled } from './installed-list.js'
import { createInstalledLookup } from './installed-lookup.js'

export const browserReadsSubsystem: Subsystem = {
  name: 'browser-reads',
  afterReady: (ctx) => {
    publishInstalledIntegrations(ctx, createInstalledLookup({
      privateSession: ctx.privateSession,
      changes: () => ctx.integrations?.onChange,
      build: async () => {
        const { integrations } = ctx
        if (integrations === undefined) return []
        // The pin the integrations' own store holds for the offering site, never the site's own app pin: an install does not write that one.
        const bundles = nodeLoaderStorageIn(bundlesRoot(ctx.app.getPath('userData')))
        return await listInstalled({
          entries: integrations.entries(),
          names: {
            of: (origin) => ctx.integrationInstall?.packageNames.of(origin),
            list: () => ctx.integrationInstall?.packageNames.list() ?? []
          },
          protocols: BUILTIN_PROTOCOLS,
          pinOf: async (origin) => parsePinRecord(await bundles.readPin(origin).catch(() => undefined)),
          claims: BUILTIN_ADDRESSES.claimedSchemes(),
          shippedSites: new Set((ctx.preinstalledAdds ?? []).flatMap((add) => offeringSite({ origin: add.origin }) ?? []))
        })
      }
    }))
    publishClientId(ctx, createClientIdLookup(liveInstallId, ctx.privateSession))
  }
}

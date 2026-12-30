// The one `GivenSites` of the running browser: the three subsystems that ask, and the two places that reset permissions, share it.
import { join } from 'node:path'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import type { SubsystemContext } from '../registry.js'
import { currentDefaultProfileDir } from '../default-profile/default-profile-dir.js'
import { defaultProfileOn } from '../default-profile/default-profile.js'
import { readSitePermissions } from '../default-profile/site-permissions.js'
import { declinedApps } from '../install/declined-apps.js'
import { originOf } from '../integrations/install-entry-points.js'
import { loadedAsNamed, pinnedFromProvenName } from '../verifier/loaded-under-origin.js'
import { GivenRecord } from './given-record.js'
import { createGivenSites } from './given-sites.js'
import type { GivenSites } from './given-sites.js'

const made = new WeakMap<SubsystemContext, GivenSites>()

/** Throws before `ctx.broker` is published, as the subsystems that ask do. */
export function givenSitesOf (ctx: SubsystemContext): GivenSites {
  const held = made.get(ctx)
  if (held !== undefined) return held
  if (ctx.broker === undefined) throw new Error('the sites the default profile gives permissions to need ctx.broker')
  const listed = defaultProfileOn(process.env) ? readSitePermissions(currentDefaultProfileDir()) : []
  const given = createGivenSites({
    sites: new Map(listed.map((site) => [originOf(site), site])),
    broker: ctx.broker,
    record: new GivenRecord(ctx.privateSession ? undefined : join(ctx.app.getPath('userData'), 'given-permissions.json')),
    named: async (origin, tab) => await loadedAsNamed(origin, tab, async () => isOriginServedFromCacheSync(origin) && pinnedFromProvenName((await ctx.loader?.pinFor(origin))?.content)),
    refused: (origin) => declinedApps()?.has(origin) === true
  })
  made.set(ctx, given)
  return given
}

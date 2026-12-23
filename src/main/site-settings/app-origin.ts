// What the per-site surfaces ask about an app (a site with a manifest). An app is a website to all of them
// (ADR-0133): it is asked the same questions and follows the same stored answers and Settings defaults. Its
// manifest changes one thing, the kinds it declares: those are decided by its grant, never by a per-site question.
import type { CapabilityKind } from '../../contracts/index.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import type { SubsystemContext } from '../registry.js'

/** The manifest declares `capability`, or the origin holds it. */
export function declaresCapability (ctx: Pick<SubsystemContext, 'broker'>, origin: string, capability: CapabilityKind): boolean {
  return ctx.broker?.app.declaresSync(origin, capability) === true
}

/** An origin holding grants: its stored answers go when the person removes its data. */
export function isAppOrigin (ctx: Pick<SubsystemContext, 'broker'>, origin: string): boolean {
  return ctx.broker?.app.hasGrantsSync(origin) === true
}

/** `isAppOrigin`, or an origin the broker registered or the cache serves: the screen-share picker names such a page as an app. */
export function isRegisteredAppOrigin (ctx: Pick<SubsystemContext, 'broker'>, origin: string): boolean {
  return ctx.broker?.app.isRegisteredSync(origin) === true || isOriginServedFromCacheSync(origin) || isAppOrigin(ctx, origin)
}

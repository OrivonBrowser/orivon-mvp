// What a page whose request meets an Account that needs setup is shown, before any sheet could open: the wallet's notice on the tab of the page, so that the person
// is told at the moment the site asks. The site is told nothing of it: its call fails in the router's one wording, once the notice is closed or the call is no longer wanted.
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { originOf, placeOf } from './asking-place.js'
import type { PlaceDeps } from './asking-place.js'
import type { WalletNotice } from './wallet-notice.js'

/** Tells the person that the Account a call would use needs setup. Resolves when the notice is closed or the call is no longer wanted; never rejects. */
export type NeedsSetupNotice = (parties: ServedParties, context: ProviderContext) => Promise<void>

/** How long a tab is left alone on a site after the person closed the notice there: the way a connect notice that was closed is not put again to the same tab at once. */
const QUIET_MS = 30_000

export function createNeedsSetupNotice (deps: { readonly places: PlaceDeps, readonly notice: WalletNotice }): NeedsSetupNotice {
  // Per tab, the sites whose notice the person closed, and until when that stands.
  const closed = new WeakMap<object, Map<string, number>>()
  return async (parties, context) => {
    const place = placeOf(parties, deps.places)
    // Only the tab of the page that asked, and only while it is still on the site: a chain no tab started, and a tab that left, have no one in front of them to tell.
    if (place.kind !== 'tab' || !place.stillOn()) return
    const origin = originOf(place.root)
    if (origin === undefined || typeof place.contents !== 'object' || place.contents === null) return
    const quiet = closed.get(place.contents) ?? new Map<string, number>()
    if ((quiet.get(origin) ?? 0) > Date.now()) return
    const caller: CodeGrantCaller = { window: () => undefined, stillOn: () => place.stillOn(), id: place.contents, contents: () => place.contents }
    await deps.notice('needs-setup', origin, caller, context.signal)
    // A call that stopped waiting (the page left, or its time ran out) did not see the person close anything.
    if (context.signal.aborted) return
    const now = Date.now()
    for (const [site, until] of quiet) if (until <= now) quiet.delete(site)
    quiet.set(origin, now + QUIET_MS)
    closed.set(place.contents, quiet)
  }
}

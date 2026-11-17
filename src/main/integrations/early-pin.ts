// The pin a page node's tests need before the person is asked, and what takes it back when nothing is added.
import type { CheckPin } from './item-run-checks.js'
import type { InstallPlan } from './install-plan.js'
import type { InstallRunDeps } from './install-runner.js'
import type { FetchedBundle, PinResult } from './integration-bundles.js'
import { oweBeforePin } from './remove-integration.js'

/**
 * The pin a page node's tests need before the person is asked: its host serves the bundle from the integrations' store, so the
 * bundle is pinned first and taken back with the rest when nothing is added. A pin another record of the origin holds stays.
 */
export interface EarlyPin extends CheckPin {
  /** Releases the origin's bundle, unless a record of the origin holds one. */
  readonly takeBack: () => Promise<void>
}

export function pinEarly (deps: InstallRunDeps, plan: InstallPlan, bundle: FetchedBundle): EarlyPin {
  let pinning: Promise<PinResult> | undefined
  let hash: string | undefined
  let held = false
  let owes = false
  const holds = (): boolean => deps.integrations.grants.list().some((grant) => grant.origin === plan.origin && grant.bundleHash !== undefined) || deps.integrations.holdsUnreadable(plan.origin)
  return {
    ensure: async () => await (pinning ??= (async () => {
      held = holds()
      owes = oweBeforePin(deps, plan.origin)
      const pinned = await deps.bundles.pin(bundle)
      if (pinned.ok) hash = pinned.bundleHash
      return pinned
    })()),
    hash: () => hash,
    // The entry written for this pin goes once the files are gone, and stays when they could not be removed. A record of the origin that came while the person
    // decided (the sheet waits outside the install's turn) holds the bundle now, and it stays.
    takeBack: async () => {
      if (!held && hash !== undefined && !holds()) await deps.bundles.release(plan.origin)
      if (owes) deps.owed?.drop(plan.origin)
    }
  }
}

